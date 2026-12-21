import { describe, it, expect } from 'vitest'
import { montarAvisoBoletoPdf } from './avisoBoletoPdf'
import type { BoletoLido } from './boletoPdf'
import type { ResultadoCobrancasPdf } from './gravarCobrancasDoPdf'

const URL = 'https://app.teste'

const unico = (over: Partial<BoletoLido> = {}): BoletoLido => ({
  valor: 1500, vencimento: '2026-12-19', beneficiario: 'HIGA COMERCIO', cobradoPor: null,
  documento: '10', totalDeCobrancas: 1, outrasCobrancas: [], ...over,
})

const quatro = (): BoletoLido => unico({
  valor: 1029.25, beneficiario: 'MINAS PECAS', totalDeCobrancas: 4,
  outrasCobrancas: [
    { valor: 1029.25, vencimento: '2027-01-19', documento: null },
    { valor: 1029.25, vencimento: '2027-02-19', documento: null },
    { valor: 1029.25, vencimento: '2027-03-19', documento: null },
  ],
})

const criadasDe = (b: BoletoLido) => [
  { vencimento: b.vencimento, valor: b.valor, documento: b.documento },
  ...b.outrasCobrancas.map(c => ({ vencimento: c.vencimento, valor: c.valor, documento: c.documento })),
]

const res = (over: Partial<ResultadoCobrancasPdf> = {}): ResultadoCobrancasPdf => ({
  criadas: [], jaExistiam: 0, falhas: 0, mensagemErro: null, ...over,
})

describe('montarAvisoBoletoPdf', () => {
  it('boleto único: mensagem de sempre, sem lista', () => {
    const b = unico()
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b) }), URL)
    expect(t).toContain('Boleto lido de um PDF')
    expect(t).toContain('R$ 1.500,00')
    expect(t).toContain('19/12')
    expect(t).toContain(`${URL}/contas`)
    expect(t).not.toContain('parcelas criadas')
  })

  it('documento diz ter mais parcelas mas só uma foi lida: manda lançar à mão', () => {
    const b = unico({ totalDeCobrancas: 12 })
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b) }), URL)
    expect(t).toContain('12 parcelas')
    expect(t).toContain('só consegui ler uma')
  })

  it('várias parcelas: uma linha por parcela, com data e valor', () => {
    const b = quatro()
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b) }), URL)
    expect(t).toContain('4 parcelas criadas')
    expect(t).toContain('1. vence 19/12')
    expect(t).toContain('2. vence 19/01')
    expect(t).toContain('3. vence 19/02')
    expect(t).toContain('4. vence 19/03')
    expect(t.match(/R\$ 1\.029,25/g)?.length).toBeGreaterThanOrEqual(4)
  })

  it('mostra o total quando todas entraram, para comparar com a nota', () => {
    const b = quatro()
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b) }), URL)
    expect(t).toContain('Total: R$ 4.117,00')
    expect(t).toContain('compare com o valor da nota')
  })

  it('NÃO mostra total quando só parte entrou (já existiam)', () => {
    const b = quatro()
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b).slice(2), jaExistiam: 2 }), URL)
    expect(t).not.toContain('Total:')
    expect(t).toContain('2 parcela(s) já estavam no sistema')
  })

  it('falha em parte: avisa que NÃO entrou e que tenta de novo', () => {
    const b = quatro()
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b).slice(0, 3), falhas: 1 }), URL)
    expect(t).toContain('1 parcela(s) NÃO entraram')
    expect(t).toContain('tento de novo')
    expect(t).not.toContain('Total:')
  })

  it('leu menos parcelas do que o documento tem: diz quantas faltam lançar', () => {
    const b = quatro()
    b.totalDeCobrancas = 6
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b) }), URL)
    expect(t).toContain('6 parcelas, mas só 4 foram lidas')
    expect(t).toContain('As outras 2 precisam ser lançadas à mão')
  })

  it('leitura completa não traz aviso de parcela faltando', () => {
    const b = quatro()
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b) }), URL)
    expect(t).not.toContain('lançadas à mão')
    expect(t).not.toContain('⚠️')
  })

  it('sempre manda conferir contra o papel e dá o endereço', () => {
    const b = quatro()
    const t = montarAvisoBoletoPdf(b, res({ criadas: criadasDe(b) }), URL)
    expect(t).toContain('Confira valor e data')
    expect(t).toContain(`${URL}/contas`)
  })
})
