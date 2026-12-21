import { describe, it, expect } from 'vitest'
import { resumirGravacao } from './resumoBoletos'
import type { ItemCobrancaWeb, ResultadoCobrancaWeb } from './tipos'

const item = (vencimento: string, resultado: ResultadoCobrancaWeb, valor = 1029.25): ItemCobrancaWeb =>
  ({ vencimento, valor, resultado })

const criada = { status: 'criada', id: 'x' } as const

describe('resumirGravacao', () => {
  it('tudo criado: sucesso, com uma linha por vencimento em português', () => {
    const r = resumirGravacao([
      item('2026-12-19', criada), item('2027-01-19', criada),
      item('2027-02-19', criada), item('2027-03-19', criada),
    ])
    expect(r.tipo).toBe('sucesso')
    expect(r.titulo).toBe('4 contas criadas.')
    expect(r.linhas).toHaveLength(4)
    expect(r.linhas[0]).toContain('19/12/2026')
    expect(r.linhas[0]).toContain('1.029,25')
    expect(r.linhas[0]).toContain('criada')
  })

  it('singular quando é uma só', () => {
    expect(resumirGravacao([item('2026-12-19', criada)]).titulo).toBe('1 conta criada.')
  })

  it('o que já existia aparece, e não vira alarme', () => {
    const r = resumirGravacao([
      item('2026-12-19', { status: 'parcela-repetida', contaId: 'a' }),
      item('2027-01-19', criada),
      item('2027-02-19', criada),
    ])
    expect(r.tipo).toBe('sucesso')
    expect(r.titulo).toBe('2 contas criadas · 1 já existia.')
    expect(r.linhas[0]).toContain('já existia — nada foi criado')
  })

  it('duplicada e parcela-repetida contam juntas como "já existia"', () => {
    const r = resumirGravacao([
      item('2026-12-19', { status: 'duplicada' }),
      item('2027-01-19', { status: 'parcela-repetida', contaId: 'a' }),
    ])
    expect(r.titulo).toBe('2 já existiam.')
  })

  // O ponto desta função: o dono não pode achar que as 4 nasceram quando 1 falhou.
  it('falha em uma cobrança vira AVISO e diz qual não foi gravada', () => {
    const r = resumirGravacao([
      item('2026-12-19', criada),
      item('2027-01-19', { status: 'erro', mensagem: 'banco fora' }),
      item('2027-02-19', criada),
    ])
    expect(r.tipo).toBe('aviso')
    expect(r.titulo).toBe('2 contas criadas · 1 falhou.')
    expect(r.linhas[1]).toContain('NÃO foi gravada')
    expect(r.linhas[1]).toContain('19/01/2027')
    // E diz que repetir é seguro — sem isso o dono teria medo de duplicar.
    expect(r.linhas[1]).toContain('não duplicam')
  })

  it('conta encerrada pede conferência: aviso, com o estado dela na frase', () => {
    const r = resumirGravacao([
      item('2026-12-19', { status: 'conta-encerrada', contaId: 'a', statusConta: 'paga' }),
      item('2027-01-19', criada),
    ])
    expect(r.tipo).toBe('aviso')
    expect(r.linhas[0]).toContain('já existe uma conta paga')
    expect(r.linhas[0]).toContain('confira')
  })

  it('adotada: diz que foi amarrada à nota', () => {
    const r = resumirGravacao([item('2026-12-19', { status: 'adotada', id: 'a' })])
    expect(r.tipo).toBe('sucesso')
    expect(r.titulo).toBe('1 amarrada à nota.')
    expect(r.linhas[0]).toContain('amarrada à nota')
  })

  it('a ordem das linhas é a ordem recebida', () => {
    const r = resumirGravacao([item('2026-12-19', criada), item('2027-03-19', criada)])
    expect(r.linhas[0]).toContain('19/12/2026')
    expect(r.linhas[1]).toContain('19/03/2027')
  })

  it('lista vazia não finge sucesso', () => {
    const r = resumirGravacao([])
    expect(r.titulo).toBe('Nada foi gravado.')
  })
})
