// Tipos compartilhados da tela de Contas a Pagar.
//
// Ficam num arquivo próprio, separado de page.tsx e de lista-contas.tsx, para
// evitar importação circular: se os tipos ficassem em page.tsx, lista-contas.tsx
// precisaria importar de lá — e page.tsx já importa `ListaContas` de
// lista-contas.tsx. Duas pontas se importando uma da outra quebra de um jeito
// confuso de diagnosticar (ver Step 1 do brief da Task 8).

// As duas propriedades da família. Repetido no schema da API (edicaoSchema em
// api/src/routes/contas.ts) e no CHECK das migrations 014/015 — os três PRECISAM mudar juntos.
export const PROPRIEDADES = ['MG', 'TJ', 'MT'] as const
export type Propriedade = typeof PROPRIEDADES[number]

// Formas de pagamento. Mesma regra: repetido no schema da API e no CHECK da
// migration 016 — os três PRECISAM mudar juntos.
export const FORMAS_PAGAMENTO = ['PIX', 'BOLETO', 'TED'] as const
export type FormaPagamento = typeof FORMAS_PAGAMENTO[number]

export type Conta = {
  id: string
  descricao: string
  fornecedor: string | null
  categoria: string | null
  vencimento: string | null   // 'YYYY-MM-DD' — vazio quando a NF-e não informou
  valor: number | null
  valor_estimado: boolean
  status: 'aguardando' | 'aberta' | 'paga' | 'dispensada'
}

export type ContaAPI = Conta & {
  data_pagamento: string | null
  valor_pago: number | null
  observacao: string | null
  nota_fiscal_id: string | null
  // Id do lançamento que este pagamento criou em lancamentos_financeiros — null
  // quando a conta veio de NF-e (o gasto já mora nos itens da nota, nenhum
  // lançamento "conta paga" é criado; ver precisaCriarLancamento em
  // api/src/services/contas/pagamento.ts). Usado pra saber se o aviso "corrija
  // também no Financeiro" faz sentido pra ESTA conta (achado do Apolo, 18/08/2026).
  lancamento_id: string | null
  numero_parcela: number | null
  total_parcelas: number | null
  // De qual propriedade é a conta. null = o dono ainda não marcou. Alimenta a
  // coluna CC do Excel (ver linhasLivroCaixa em exportar.ts).
  propriedade: Propriedade | null
  // Como a conta foi paga. null = o dono ainda não marcou. Alimenta a coluna
  // DEPENDÊNCIA ORIGEM do Excel (ver linhasLivroCaixa em exportar.ts).
  forma_pagamento: FormaPagamento | null
  created_at: string
  contas_recorrentes: { avisar_dias_antes: number; periodicidade: string } | null
  // Número da nota fiscal que originou a conta — vem do join com notas_fiscais
  // (ver rota GET /contas). null para conta fixa/avulsa (sem nota_fiscal_id).
  notas_fiscais: { numero: string } | null
}

// Rótulo de cada status para o usuário final. Mora aqui, e não em
// lista-contas.tsx, porque a exportação para Excel (exportar.ts) precisa do
// MESMO texto: um relatório que chama de "Quitada" o que a tela chama de
// "Paga" faz o leitor duvidar se são a mesma coisa. E `exportar.ts` é lógica
// pura — importar de um .tsx arrastaria React e ícones pro teste unitário.
export const STATUS_LABEL: Record<Conta['status'], string> = {
  aguardando: 'Aguardando',
  aberta:     'Aberta',
  paga:       'Paga',
  dispensada: 'Dispensada',
}

// ─── Importação de boleto avulso ─────────────────────────────────────────────
// Espelham BoletoLido/NotaSugerida/PreviewBoleto de
// api/src/services/contas/{boletoPdf,casarNota,importarBoleto}.ts. Repetidos
// aqui porque o front não importa do back — os dois lados PRECISAM mudar juntos.

export type CobrancaLidaWeb = {
  valor: number
  vencimento: string          // 'YYYY-MM-DD'
  documento: string | null
}

export type BoletoLidoWeb = {
  valor: number
  vencimento: string          // 'YYYY-MM-DD'
  /** O "Beneficiário Final" quando existe — é ele que bate com a nota. */
  beneficiario: string
  /** Banco/fundo que cobra, quando a cobrança foi cedida. Vai no extrato. */
  cobradoPor: string | null
  documento: string | null
  /** Quantas cobranças o documento DIZ ter. Pode ser maior que `1 + outrasCobrancas.length`. */
  totalDeCobrancas: number
  /** As cobranças lidas além desta (a primeira está em valor/vencimento). Vazio no boleto comum. */
  outrasCobrancas: CobrancaLidaWeb[]
}

// O que a rota POST /contas/boleto devolve para CADA cobrança de um documento
// parcelado. Espelha ResultadoCobranca de api/src/services/contas/importarBoleto.ts.
export type ResultadoCobrancaWeb =
  | { status: 'criada'; id: string }
  | { status: 'adotada'; id: string }
  | { status: 'duplicada' }
  | { status: 'parcela-repetida'; contaId: string }
  | { status: 'conta-encerrada'; contaId: string; statusConta: string }
  | { status: 'erro'; mensagem: string }

export type ItemCobrancaWeb = {
  vencimento: string
  valor: number
  resultado: ResultadoCobrancaWeb
}

export type ContaDaNotaWeb = {
  id: string
  valor: number | null
  vencimento: string | null
  status: string
}

export type NotaSugeridaWeb = {
  id: string
  numero: string
  emitente_nome: string
  valor_total: number
  data_emissao: string
  /** Contas a pagar que a nota já tem — para o dono distinguir parcela nova de boleto repetido. */
  contas: ContaDaNotaWeb[]
  /**
   * A nota lançou gasto no Financeiro? Amarrar numa que NÃO lançou faz o
   * dinheiro sair do banco sem virar despesa em tela nenhuma — pior que
   * dobrado, porque dobrado o dono enxerga. O servidor recusa; a tela avisa.
   */
  lancouGasto: boolean
  /** Por que esta nota foi sugerida, em português. */
  motivos: string[]
}

// Só a variante que chega como 200. 'nao-boleto' (422) e 'falha' (503) chegam
// como erro HTTP lançado, com a mensagem em português pronta em `.message`.
export type PreviewBoletoWeb = {
  status: 'lido'
  boleto: BoletoLidoWeb
  sugestoes: NotaSugeridaWeb[]
  /**
   * Qual sugestão a tela pode deixar marcada, ou `null` para não marcar nada.
   * Decidido no SERVIDOR (`sugestaoParaPreSelecionar`, com teste): é decisão
   * sobre dinheiro e não pode morar dentro do JSX.
   */
  preSelecionar: string | null
}

// Começo do texto que a API grava em `observacao` quando o boleto nasceu apesar de a
// nota dizer cartão/dinheiro (PREFIXO_CONFERIR em api/src/services/contas/deNotaFiscal.ts).
// Repetido aqui porque o front não importa do back — os dois lados PRECISAM mudar juntos
// se este texto mudar. A coluna é campo livre e guarda outras anotações; só o que começa
// com este prefixo vira alerta na tela.
export const PREFIXO_CONFERIR = 'Conferir antes de pagar:'

// Conta encerrada (paga ou dispensada) não entra em nenhum total pendente, não
// pode ficar "atrasada" e sai da fila de ações. page.tsx usa isto em
// calcularTotais e no filtro/ordenação da lista; lista-contas.tsx usa isto para
// decidir quais botões mostrar em cada linha. Um só lugar de verdade, em vez de
// repetir `new Set(['paga', 'dispensada'])` nos dois arquivos.
export const ENCERRADAS = new Set<Conta['status']>(['paga', 'dispensada'])
