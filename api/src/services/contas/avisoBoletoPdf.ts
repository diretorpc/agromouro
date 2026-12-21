import type { BoletoLido } from './boletoPdf'
import type { ResultadoCobrancasPdf } from './gravarCobrancasDoPdf'
import { reais, ddmm } from './formato'

/**
 * O WhatsApp que o robô manda quando cria contas a partir de um boleto em PDF.
 *
 * Ninguém confirmou o que o robô leu, então a mensagem é a única conferência:
 * lista CADA parcela criada (valor e data) e, quando o documento diz ter mais
 * cobranças do que foram lidas, diz quantas ficaram de fora. Nada é calado.
 */
export function montarAvisoBoletoPdf(
  boleto: BoletoLido,
  r: ResultadoCobrancasPdf,
  appUrl: string,
): string {
  const lidas = 1 + (boleto.outrasCobrancas ?? []).length
  const confira = `Veio sem XML, então li do papel. Confira valor e data antes de pagar: ${appUrl}/contas`

  if (lidas === 1) {
    const faltam = boleto.totalDeCobrancas > 1
      ? `\n\n⚠️ *Este documento tem ${boleto.totalDeCobrancas} parcelas* — só consegui ler uma. ` +
        `Lance as outras à mão em ${appUrl}/contas`
      : ''
    return `📎 *Boleto lido de um PDF*\n\n` +
      `${boleto.beneficiario}\n` +
      `${reais(boleto.valor)} — vence ${ddmm(boleto.vencimento)}\n\n` +
      confira + faltam
  }

  const linhas = r.criadas.map((c, i) =>
    `${i + 1}. vence ${ddmm(c.vencimento)} — ${reais(c.valor)}`).join('\n')

  // A soma só aparece quando TODAS entraram agora; somar uma parte (as outras já
  // existiam, ou falharam) daria um número que o dono compararia com a nota e
  // acharia errado.
  const soma = r.criadas.length === lidas && r.falhas === 0
    ? `\nTotal: ${reais(r.criadas.reduce((s, c) => s + c.valor, 0))} — compare com o valor da nota.`
    : ''

  const avisos: string[] = []
  if (r.jaExistiam > 0) {
    avisos.push(`${r.jaExistiam} parcela(s) já estavam no sistema e não foram repetidas.`)
  }
  if (r.falhas > 0) {
    avisos.push(`${r.falhas} parcela(s) NÃO entraram agora por erro; tento de novo no próximo ciclo (cerca de 30 min).`)
  }
  if (boleto.totalDeCobrancas > lidas) {
    avisos.push(
      `O documento tem ${boleto.totalDeCobrancas} parcelas, mas só ${lidas} foram lidas com segurança. ` +
      `As outras ${boleto.totalDeCobrancas - lidas} precisam ser lançadas à mão.`,
    )
  }

  return `📎 *Boleto lido de um PDF — ${r.criadas.length} parcelas criadas*\n\n` +
    `${boleto.beneficiario}\n${linhas}${soma}\n\n` +
    confira +
    (avisos.length ? `\n\n⚠️ ${avisos.join('\n⚠️ ')}` : '')
}
