import { describe, it, expect } from 'vitest'
import { validarBoletoLido, MAX_OUTRAS_COBRANCAS } from './boletoPdf'

// A leitura em si (a chamada de IA) não dá para testar de mesa. O que dá — e o
// que decide se um boleto entra ou não no sistema — e a validacao do que voltou.
// Ela e a unica coisa entre uma leitura errada e uma conta a pagar errada.

const HOJE = '2026-08-14'

function lido(over: Record<string, unknown> = {}) {
  return {
    ehBoleto: true,
    valor: 642.22,
    vencimento: '2026-09-02',
    beneficiario: 'HIGA COMERCIO E DISTRIBUICAO LTDA',
    documento: '76593',
    beneficiarioFinal: null,
    ...over,
  }
}

describe('validarBoletoLido — aceita boleto bom', () => {
  it('boleto completo passa e devolve os campos limpos', () => {
    const r = validarBoletoLido(lido(), HOJE)
    expect(r).toEqual({
      valor: 642.22,
      vencimento: '2026-09-02',
      beneficiario: 'HIGA COMERCIO E DISTRIBUICAO LTDA',
      documento: '76593',
      cobradoPor: null,
      totalDeCobrancas: 1,
      outrasCobrancas: [],
    })
  })

  it('tira espaco sobrando do beneficiario e do documento', () => {
    const r = validarBoletoLido(lido({ beneficiario: '  HIGA  ', documento: ' 76593 ' }), HOJE)
    expect(r?.beneficiario).toBe('HIGA')
    expect(r?.documento).toBe('76593')
  })

  it('sem documento e sem beneficiario legivel, ainda vira boleto', () => {
    // Valor e data sao o que importa para pagar. Recusar por causa do NOME
    // seria perder um boleto de verdade por um detalhe cosmetico.
    const r = validarBoletoLido(lido({ documento: null, beneficiario: null }), HOJE)
    expect(r?.valor).toBe(642.22)
    expect(r?.beneficiario).toBe('Fornecedor não identificado')
    expect(r?.documento).toBeNull()
  })

  it('boleto vencido ha poucos dias ainda entra — atrasado precisa aparecer', () => {
    expect(validarBoletoLido(lido({ vencimento: '2026-08-01' }), HOJE)).not.toBeNull()
  })
})

describe('validarBoletoLido — recusa em vez de adivinhar', () => {
  it('nao e boleto: nota fiscal, propaganda, comprovante', () => {
    expect(validarBoletoLido(lido({ ehBoleto: false }), HOJE)).toBeNull()
  })

  it('resposta vazia ou quebrada nao vira boleto', () => {
    expect(validarBoletoLido(null, HOJE)).toBeNull()
    expect(validarBoletoLido({}, HOJE)).toBeNull()
  })

  it('valor ilegivel, zero ou negativo', () => {
    for (const valor of [null, 0, -50, 'R$ 642,22', NaN, Infinity]) {
      expect(validarBoletoLido(lido({ valor }), HOJE)).toBeNull()
    }
  })

  it('data em formato errado — inclusive o formato do proprio boleto', () => {
    // '02/09/2026' e como a data aparece IMPRESSA. Se ela voltar assim, a
    // conversao falhou; gravar isso daria vencimento invalido no banco.
    for (const vencimento of [null, '02/09/2026', '2026-9-2', 'setembro', '']) {
      expect(validarBoletoLido(lido({ vencimento }), HOJE)).toBeNull()
    }
  })

  it('data que NAO EXISTE e recusada — Date.UTC rolaria para o mes seguinte', () => {
    expect(validarBoletoLido(lido({ vencimento: '2026-02-31' }), HOJE)).toBeNull()
    expect(validarBoletoLido(lido({ vencimento: '2026-13-01' }), HOJE)).toBeNull()
  })

  it('ano mal lido vira data absurda e e recusado', () => {
    // Uma conta com vencimento em 2062 nunca mais seria cobrada: ela some no
    // fim da lista e nenhum aviso de vencimento a alcanca.
    expect(validarBoletoLido(lido({ vencimento: '2062-09-02' }), HOJE)).toBeNull()
    // E um "boleto" de 2019 nao chega por e-mail hoje — e leitura errada.
    expect(validarBoletoLido(lido({ vencimento: '2019-09-02' }), HOJE)).toBeNull()
  })

  // Achados do Apolo (14/08/2026), todos provados por ele antes da correcao.
  it('valor acima do teto e recusado — a coluna e NUMERIC(12,2) e o INSERT estouraria', () => {
    // Sem esta trava o boleto se perdia num erro de banco, calado: pior que
    // recusar, porque nao ha nem log de leitura recusada para investigar.
    expect(validarBoletoLido(lido({ valor: 999_999_999_999.99 }), HOJE)).toBeNull()
    // R$ 1,06 mi (a maior nota ja vista aqui, SYAGRI) continua passando.
    expect(validarBoletoLido(lido({ valor: 1_060_000 }), HOJE)).not.toBeNull()
  })

  it("ehBoleto vindo como string 'false' nao vira boleto", () => {
    // 'false' e VERDADEIRO em JavaScript: a checagem frouxa aceitava um
    // documento que o modelo tinha acabado de dizer que nao era boleto.
    expect(validarBoletoLido(lido({ ehBoleto: 'false' }), HOJE)).toBeNull()
    expect(validarBoletoLido(lido({ ehBoleto: 'true' }), HOJE)).toBeNull()
  })
})

// Caso real medido em 14/08/2026 (boleto do Ivan): a cobranca foi cedida a um
// fundo, entao o campo "Beneficiario" traz o FUNDO e o fornecedor de verdade
// esta em "Beneficiario Final". Sem esta regra a tela mostraria um nome que o
// dono nao reconhece E a trava anti-duplicata nunca casaria com a nota.
describe('validarBoletoLido — boleto cedido a banco ou fundo', () => {
  it('o Beneficiario Final manda: e ele que esta na nota fiscal', () => {
    const r = validarBoletoLido(lido({
      beneficiario: 'MILAGRE FUNDO DE INVESTIMENTOS EM DIREITOS CREDIT N PAD',
      beneficiarioFinal: 'UBE TERRA AGRICOLA PECAS E IMPLEMENTOS LTDA',
    }), HOJE)
    expect(r?.beneficiario).toBe('UBE TERRA AGRICOLA PECAS E IMPLEMENTOS LTDA')
    // O fundo nao se perde: vai para a observacao, porque e o nome que
    // aparece no extrato do banco depois de pagar.
    expect(r?.cobradoPor).toBe('MILAGRE FUNDO DE INVESTIMENTOS EM DIREITOS CREDIT N PAD')
  })

  it('boleto comum (sem cessao) nao inventa cobrador', () => {
    const r = validarBoletoLido(lido(), HOJE)
    expect(r?.beneficiario).toBe('HIGA COMERCIO E DISTRIBUICAO LTDA')
    expect(r?.cobradoPor).toBeNull()
  })

  it('os dois campos iguais tambem nao viram cessao', () => {
    const r = validarBoletoLido(lido({ beneficiarioFinal: 'HIGA COMERCIO E DISTRIBUICAO LTDA' }), HOJE)
    expect(r?.cobradoPor).toBeNull()
  })
})

describe('validarBoletoLido — centavos e parcelas', () => {
  it('arredonda para 2 casas antes de gravar', () => {
    // O banco arredondaria sozinho (642.226 -> 642,23) e o log diria outra
    // coisa: um centavo de diferenca que ninguem conseguiria explicar depois.
    expect(validarBoletoLido(lido({ valor: 642.226 }), HOJE)?.valor).toBe(642.23)
    expect(validarBoletoLido(lido({ valor: 100.004 }), HOJE)?.valor).toBe(100)
  })

  it('carne com varias parcelas devolve a contagem — o aviso depende dela', () => {
    // So a primeira parcela vira conta. Sem esta contagem, as outras 11 de um
    // carne venciam sem log, sem aviso e sem nada na tela.
    expect(validarBoletoLido(lido({ totalDeCobrancas: 12 }), HOJE)?.totalDeCobrancas).toBe(12)
  })

  it('contagem ausente ou absurda vira 1, sem recusar o boleto', () => {
    // Numero de parcelas mal lido nao pode derrubar um boleto que tem valor e
    // data validos: o aviso e extra, a conta e o que nao pode se perder.
    for (const totalDeCobrancas of [null, 0, -3, 1.5, 'doze', undefined]) {
      const r = validarBoletoLido(lido({ totalDeCobrancas }), HOJE)
      expect(r?.totalDeCobrancas).toBe(1)
    }
  })
})

// ─── Documento com várias cobranças (carnê, nota parcelada) ───────────────────
// A 1ª cobrança vem em valor/vencimento; as demais em outrasCobrancas. Cada uma
// passa pelas MESMAS travas da primeira — é a única coisa entre uma parcela mal
// lida e uma conta a pagar errada.

const outra = (vencimento: string, valor = 1029.25, documento: string | null = null) =>
  ({ valor, vencimento, documento })

describe('validarBoletoLido — outras cobranças', () => {
  it('boleto comum não tem outras cobranças', () => {
    expect(validarBoletoLido(lido(), HOJE)?.outrasCobrancas).toEqual([])
    expect(validarBoletoLido(lido({ outrasCobrancas: [] }), HOJE)?.outrasCobrancas).toEqual([])
  })

  it('lê as demais cobranças, com valor, vencimento e documento de cada uma', () => {
    const r = validarBoletoLido(lido({
      valor: 1029.25, vencimento: '2026-09-19', documento: '144431/1', totalDeCobrancas: 4,
      outrasCobrancas: [
        outra('2026-10-19', 1029.25, '144431/2'),
        outra('2026-11-19', 1029.25, '144431/3'),
        outra('2026-12-19', 1029.25, '144431/4'),
      ],
    }), HOJE)
    expect(r?.outrasCobrancas).toEqual([
      { valor: 1029.25, vencimento: '2026-10-19', documento: '144431/2' },
      { valor: 1029.25, vencimento: '2026-11-19', documento: '144431/3' },
      { valor: 1029.25, vencimento: '2026-12-19', documento: '144431/4' },
    ])
    expect(r?.totalDeCobrancas).toBe(4)
  })

  it('ordena por vencimento, não pela ordem em que a IA respondeu', () => {
    const r = validarBoletoLido(lido({
      outrasCobrancas: [outra('2026-12-02'), outra('2026-10-02'), outra('2026-11-02')],
    }), HOJE)
    expect(r?.outrasCobrancas.map(c => c.vencimento)).toEqual(['2026-10-02', '2026-11-02', '2026-12-02'])
  })

  it('a contagem nunca fica menor que o que foi lido', () => {
    // Sem isto a tela diria "tem 2 cobranças" ao lado de uma lista de 3.
    const r = validarBoletoLido(lido({
      totalDeCobrancas: 2,
      outrasCobrancas: [outra('2026-10-02'), outra('2026-11-02')],
    }), HOJE)
    expect(r?.totalDeCobrancas).toBe(3)
  })

  it('o total dito pelo documento sobrevive quando a IA leu menos que ele', () => {
    // O aviso "só 1 de 4 foi lida" depende disto: o descarte não pode ser silencioso.
    const r = validarBoletoLido(lido({ totalDeCobrancas: 4, outrasCobrancas: [outra('2026-10-02')] }), HOJE)
    expect(r?.totalDeCobrancas).toBe(4)
    expect(r?.outrasCobrancas).toHaveLength(1)
  })

  it('descarta a cobrança ruim e mantém o boleto e as boas', () => {
    const r = validarBoletoLido(lido({
      totalDeCobrancas: 4,
      outrasCobrancas: [
        outra('2026-10-02'),
        outra('2026-02-30'),            // data que não existe
        outra('2062-11-02'),            // "2026" lido como "2062"
        outra('2026-12-02', 9_999_999), // acima do teto
        outra('2027-01-02', 0),         // valor zero
      ],
    }), HOJE)
    expect(r).not.toBeNull()
    expect(r?.outrasCobrancas.map(c => c.vencimento)).toEqual(['2026-10-02'])
    expect(r?.totalDeCobrancas).toBe(4)
  })

  it('aplica as mesmas travas da primeira: janela de vencimento e teto de valor', () => {
    const r = validarBoletoLido(lido({
      outrasCobrancas: [outra('2025-01-02'), outra('2030-01-02'), outra('2026-10-02', 5_000_001)],
    }), HOJE)
    expect(r?.outrasCobrancas).toEqual([])
  })

  it('descarta a cobrança repetida: a da primeira e as repetidas entre si', () => {
    const r = validarBoletoLido(lido({
      valor: 642.22, vencimento: '2026-09-02',
      outrasCobrancas: [
        outra('2026-09-02', 642.22),   // é a própria primeira
        outra('2026-10-02', 642.22),
        outra('2026-10-02', 642.22),   // a IA listou duas vezes
      ],
    }), HOJE)
    expect(r?.outrasCobrancas).toHaveLength(1)
  })

  it('duas cobranças de mesmo valor em datas diferentes são DUAS (carnê de parcela fixa)', () => {
    const r = validarBoletoLido(lido({
      valor: 500, vencimento: '2026-09-02',
      outrasCobrancas: [outra('2026-10-02', 500), outra('2026-11-02', 500)],
    }), HOJE)
    expect(r?.outrasCobrancas).toHaveLength(2)
  })

  it('arredonda o valor de cada cobrança para centavos', () => {
    const r = validarBoletoLido(lido({ outrasCobrancas: [outra('2026-10-02', 100.004)] }), HOJE)
    expect(r?.outrasCobrancas[0].valor).toBe(100)
  })

  it('tira espaço do documento e trata vazio como ausente', () => {
    const r = validarBoletoLido(lido({
      outrasCobrancas: [outra('2026-10-02', 1, ' 144431/2 '), outra('2026-11-02', 1, '   ')],
    }), HOJE)
    expect(r?.outrasCobrancas.map(c => c.documento)).toEqual(['144431/2', null])
  })

  it('respeita o teto de cobranças além da primeira', () => {
    const muitas = Array.from({ length: 80 }, (_, i) =>
      outra(`2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`, 100 + i))
    const r = validarBoletoLido(lido({ outrasCobrancas: muitas }), HOJE)
    expect(r?.outrasCobrancas.length).toBeLessThanOrEqual(MAX_OUTRAS_COBRANCAS)
  })

  it('lixo no lugar da lista não derruba o boleto', () => {
    for (const outrasCobrancas of [null, undefined, 'doze', 7, {}, [null, 3, 'x', {}]]) {
      const r = validarBoletoLido(lido({ outrasCobrancas }), HOJE)
      expect(r).not.toBeNull()
      expect(r?.outrasCobrancas).toEqual([])
    }
  })

  it('cobrança ruim da PRIMEIRA ainda recusa o boleto inteiro', () => {
    expect(validarBoletoLido(lido({ vencimento: '2062-09-02', outrasCobrancas: [outra('2026-10-02')] }), HOJE)).toBeNull()
  })
})
