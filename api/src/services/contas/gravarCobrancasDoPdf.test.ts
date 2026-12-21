import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { BoletoLido } from './boletoPdf'

// `gravarBoletoDoPdf` é simulado: o que importa aqui é QUANTAS vezes e com o QUÊ
// o robô o chama, e como ele resume os resultados.
const { gravarMock } = vi.hoisted(() => ({ gravarMock: vi.fn() }))
vi.mock('./gravarBoletoPdf', () => ({ gravarBoletoDoPdf: gravarMock }))

import { gravarCobrancasDoPdf } from './gravarCobrancasDoPdf'

function boleto(over: Partial<BoletoLido> = {}): BoletoLido {
  return {
    valor: 1029.25, vencimento: '2026-12-19', beneficiario: 'MINAS PECAS & ACESSORIOS LTDA',
    cobradoPor: null, documento: '144431/1', totalDeCobrancas: 1, outrasCobrancas: [], ...over,
  }
}

const quatro = (): BoletoLido => boleto({
  totalDeCobrancas: 4,
  outrasCobrancas: [
    { valor: 1029.25, vencimento: '2027-01-19', documento: '144431/2' },
    { valor: 1029.25, vencimento: '2027-02-19', documento: '144431/3' },
    { valor: 1029.25, vencimento: '2027-03-19', documento: '144431/4' },
  ],
})

beforeEach(() => {
  gravarMock.mockReset()
  gravarMock.mockResolvedValue({ status: 'criada', id: 'x' })
})

describe('gravarCobrancasDoPdf', () => {
  it('boleto de uma cobrança: uma chamada, comportamento de sempre', async () => {
    const r = await gravarCobrancasDoPdf(boleto(), 'a.pdf', 'faz-1', null)
    expect(gravarMock).toHaveBeenCalledTimes(1)
    expect(r.criadas).toHaveLength(1)
    expect(r).toMatchObject({ jaExistiam: 0, falhas: 0, mensagemErro: null })
  })

  it('cria UMA conta por cobrança, em ordem de vencimento', async () => {
    const r = await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    expect(gravarMock).toHaveBeenCalledTimes(4)
    const vencs = gravarMock.mock.calls.map(c => c[0].vencimento)
    expect(vencs).toEqual(['2026-12-19', '2027-01-19', '2027-02-19', '2027-03-19'])
    expect(r.criadas.map(c => c.vencimento)).toEqual(vencs)
  })

  it('cada conta é gravada como cobrança única, com o seu documento', async () => {
    await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    const docs = gravarMock.mock.calls.map(c => c[0].documento)
    expect(docs).toEqual(['144431/1', '144431/2', '144431/3', '144431/4'])
    for (const [b] of gravarMock.mock.calls) expect(b.outrasCobrancas).toEqual([])
  })

  it('passa arquivo, fazenda e a nota do e-mail para todas', async () => {
    await gravarCobrancasDoPdf(quatro(), 'carne.pdf', 'faz-9', 'nota-7')
    for (const c of gravarMock.mock.calls) {
      expect(c.slice(1)).toEqual(['carne.pdf', 'faz-9', 'nota-7'])
    }
  })

  it('gravação é sequencial, não em paralelo', async () => {
    let simultaneas = 0, maximo = 0
    gravarMock.mockImplementation(async () => {
      simultaneas++; maximo = Math.max(maximo, simultaneas)
      await new Promise(r => setTimeout(r, 1))
      simultaneas--
      return { status: 'criada', id: 'x' }
    })
    await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    expect(maximo).toBe(1)
  })

  it('parcelas que já existem não contam como criadas', async () => {
    gravarMock
      .mockResolvedValueOnce({ status: 'duplicada' })
      .mockResolvedValueOnce({ status: 'duplicada' })
      .mockResolvedValue({ status: 'criada', id: 'x' })
    const r = await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    expect(r.jaExistiam).toBe(2)
    expect(r.criadas.map(c => c.vencimento)).toEqual(['2027-02-19', '2027-03-19'])
    expect(r.falhas).toBe(0)
  })

  it('falha no meio NÃO impede as seguintes e fica registrada', async () => {
    gravarMock
      .mockResolvedValueOnce({ status: 'criada', id: 'a' })
      .mockResolvedValueOnce({ status: 'erro', mensagem: 'banco fora' })
      .mockResolvedValue({ status: 'criada', id: 'x' })
    const r = await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    expect(gravarMock).toHaveBeenCalledTimes(4)
    expect(r.criadas).toHaveLength(3)
    expect(r.falhas).toBe(1)
    expect(r.mensagemErro).toBe('banco fora')
  })

  it('guarda a PRIMEIRA mensagem de erro', async () => {
    gravarMock
      .mockResolvedValueOnce({ status: 'erro', mensagem: 'primeiro' })
      .mockResolvedValue({ status: 'erro', mensagem: 'outro' })
    const r = await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    expect(r.falhas).toBe(4)
    expect(r.mensagemErro).toBe('primeiro')
  })

  it('documento sem número por parcela: usa (i/n) para diferenciar as contas', async () => {
    const b = boleto({
      documento: null, totalDeCobrancas: 2,
      outrasCobrancas: [{ valor: 500, vencimento: '2027-01-19', documento: null }],
    })
    await gravarCobrancasDoPdf(b, 'a.pdf', 'faz-1', null)
    expect(gravarMock.mock.calls.map(c => c[0].documento)).toEqual(['parcela 1/2', 'parcela 2/2'])
  })

  it('reenviar o mesmo e-mail depois de falha parcial não duplica o que entrou', async () => {
    // 1ª passada: parcela 2 falha.
    gravarMock
      .mockResolvedValueOnce({ status: 'criada', id: 'a' })
      .mockResolvedValueOnce({ status: 'erro', mensagem: 'x' })
      .mockResolvedValue({ status: 'criada', id: 'x' })
    await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    // 2ª passada: o banco acusa as que já existem; só a que faltou nasce.
    gravarMock.mockReset()
    gravarMock
      .mockResolvedValueOnce({ status: 'duplicada' })
      .mockResolvedValueOnce({ status: 'criada', id: 'b' })
      .mockResolvedValue({ status: 'duplicada' })
    const r = await gravarCobrancasDoPdf(quatro(), 'a.pdf', 'faz-1', null)
    expect(r.criadas.map(c => c.vencimento)).toEqual(['2027-01-19'])
    expect(r.jaExistiam).toBe(3)
  })
})
