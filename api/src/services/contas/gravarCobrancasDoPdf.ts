import { expandirCobrancas, type BoletoLido } from './boletoPdf'
import { gravarBoletoDoPdf } from './gravarBoletoPdf'

export type CobrancaCriada = { vencimento: string; valor: number; documento: string | null }

export type ResultadoCobrancasPdf = {
  /** As contas que nasceram agora, na ordem de vencimento. */
  criadas: CobrancaCriada[]
  /** Já estavam no sistema (XML do mesmo e-mail, ou o e-mail voltando num novo ciclo). */
  jaExistiam: number
  /** Não entraram por erro de banco. Quem chama NÃO pode fechar o e-mail. */
  falhas: number
  mensagemErro: string | null
}

/**
 * Grava TODAS as cobranças lidas de um PDF, uma conta por vencimento. É o
 * caminho do robô do e-mail: o mesmo que a tela usa (`expandirCobrancas`), só
 * que sem ninguém para conferir antes — por isso nada aqui descarta ou chuta.
 *
 * Uma por vez e em ordem: duas gravações em paralelo disputariam a checagem de
 * duplicata de `gravarBoletoDoPdf`. Uma que falha não impede as seguintes, e
 * repetir é seguro — o que já entrou volta como 'duplicada' e não nasce de novo.
 * É isso que deixa o e-mail voltar no ciclo seguinte quando algo falha no meio.
 */
export async function gravarCobrancasDoPdf(
  boleto: BoletoLido,
  arquivo: string,
  fazendaId: string,
  notaDoEmail: string | null,
): Promise<ResultadoCobrancasPdf> {
  const resultado: ResultadoCobrancasPdf = { criadas: [], jaExistiam: 0, falhas: 0, mensagemErro: null }

  for (const c of expandirCobrancas(boleto)) {
    const r = await gravarBoletoDoPdf(c, arquivo, fazendaId, notaDoEmail)
    if (r.status === 'criada') {
      resultado.criadas.push({ vencimento: c.vencimento, valor: c.valor, documento: c.documento })
    } else if (r.status === 'duplicada') {
      resultado.jaExistiam++
    } else {
      resultado.falhas++
      resultado.mensagemErro ??= r.mensagem
    }
  }

  return resultado
}
