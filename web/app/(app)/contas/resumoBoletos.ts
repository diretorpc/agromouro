// Texto do resultado de importar um documento com VÁRIAS cobranças.
//
// Mora FORA do dialog pelo mesmo motivo de `exportar.ts`: é a única defesa contra
// o dono achar que as 4 contas nasceram quando 1 falhou, e JSX não tem teste neste
// projeto (vitest em ambiente `node`, sem jsdom). Solto no .tsx, um refactor de
// layout apagaria a frase com a suíte inteira verde.
//
// Escrito para quem não é técnico: diz o que aconteceu com CADA vencimento, e o
// que fazer quando algo não nasceu.

import type { ItemCobrancaWeb, ResultadoCobrancaWeb } from './tipos'

export type ResumoGravacao = {
  /** 'sucesso' só quando nada pede atenção; senão 'aviso'. */
  tipo: 'sucesso' | 'aviso'
  titulo: string
  /** Uma linha por cobrança, na ordem de vencimento. */
  linhas: string[]
}

// Formatação própria, e não `fmtBRL`/`fmtDate` de lista-contas.tsx: importar de um
// .tsx arrastaria React e ícones para o teste unitário (mesma razão de
// `STATUS_LABEL` morar em tipos.ts).
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string) => {
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

function frase(r: ResultadoCobrancaWeb): string {
  switch (r.status) {
    case 'criada':
      return 'criada'
    case 'adotada':
      return 'já existia solta; agora está amarrada à nota'
    case 'duplicada':
    case 'parcela-repetida':
      return 'já existia — nada foi criado'
    case 'conta-encerrada':
      // Não tranquiliza: a conta que existe está num estado que impede amarrar, e o
      // dono precisa olhar — mesma regra do aviso de uma cobrança só.
      return `já existe uma conta ${r.statusConta} com este valor e vencimento — nada foi feito, confira`
    case 'erro':
      return 'NÃO foi gravada — tente importar de novo (as já criadas não duplicam)'
  }
}

export function resumirGravacao(itens: ItemCobrancaWeb[]): ResumoGravacao {
  const conta = (...status: ResultadoCobrancaWeb['status'][]) =>
    itens.filter(i => status.includes(i.resultado.status)).length

  const criadas   = conta('criada')
  const adotadas  = conta('adotada')
  const jaExistia = conta('duplicada', 'parcela-repetida')
  const encerradas = conta('conta-encerrada')
  const falhas    = conta('erro')

  const partes: string[] = []
  if (criadas)    partes.push(plural(criadas, 'conta criada', 'contas criadas'))
  if (adotadas)   partes.push(plural(adotadas, 'amarrada à nota', 'amarradas à nota'))
  if (jaExistia)  partes.push(plural(jaExistia, 'já existia', 'já existiam'))
  if (encerradas) partes.push(plural(encerradas, 'já existe e está encerrada', 'já existem e estão encerradas'))
  if (falhas)     partes.push(plural(falhas, 'falhou', 'falharam'))

  return {
    // Falha e conta encerrada pedem uma ação do dono; as demais são só informação.
    tipo: falhas || encerradas ? 'aviso' : 'sucesso',
    titulo: partes.length > 0 ? `${partes.join(' · ')}.` : 'Nada foi gravado.',
    linhas: itens.map(i => `${dia(i.vencimento)} · ${brl(i.valor)} — ${frase(i.resultado)}`),
  }
}
