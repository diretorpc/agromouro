import Anthropic from '@anthropic-ai/sdk'
import { dataExiste, diasEntre } from './datas'

// Lê um boleto em PDF e devolve o que dá para pagar com ele: valor, vencimento
// e quem está cobrando. Existe porque o XML da NF-e nem sempre chega.
//
// O caso que criou este arquivo (14/08/2026): chega o e-mail do fornecedor com a
// nota em PDF e o boleto em PDF, sem XML nenhum. Hoje o sistema ignora esse
// e-mail inteiro — não entra gasto, não entra estoque, não nasce boleto, e
// NINGUÉM é avisado. O boleto vence no silêncio. Ler o PDF não substitui o XML
// (que é o documento fiscal, assinado); resolve só a parte que dói: a data.
//
// Por que só o boleto, e não a nota inteira: um boleto tem quatro números
// grandes e padronizados, e um erro de leitura aparece na tela antes de alguém
// pagar. A nota tem dezenas de linhas, e um "6" lido como "8" numa quantidade
// entraria no estoque calado. A nota continua exigindo XML, de propósito.

// Quem manda no nome do modelo é a Anthropic, no tempo dela — então ele vem do
// ambiente, não cravado aqui (regra ETC do CLAUDE.md). O padrão é o modelo bom:
// ler valor e data de um boleto é decisão sobre dinheiro, e economizar no
// modelo para errar um dígito seria economia cara.
const MODELO = process.env.ANTHROPIC_MODEL_BOLETO ?? 'claude-opus-5'

// Uma nota escaneada inteira não cabe no orçamento de um boleto — e um PDF
// gigante quase nunca é boleto. Anexo acima disto é ignorado sem chamar a IA.
const LIMITE_MB = 8

// Teto de sanidade para o valor. A coluna do banco é NUMERIC(12,2): um valor
// acima disso faz o INSERT estourar, e o boleto se perde num erro de banco em
// vez de virar conta. R$ 5 milhões fica bem acima da maior nota já vista aqui
// (SYAGRI, R$ 1,06 mi) e bem abaixo do limite da coluna. Achado do Apolo.
const VALOR_MAX = 5_000_000

// Vencimento fora desta janela é leitura errada, não boleto excêntrico: ninguém
// manda por e-mail um boleto que venceu há mais de meio ano, nem um que vence
// depois de dois anos. Sem esta trava, um "2026" lido como "2062" viraria uma
// conta que some no fim da lista e nunca mais é cobrada.
const DIAS_PASSADO_MAX = 180
const DIAS_FUTURO_MAX  = 730

// Uma cobrança de um carnê ou de uma nota parcelada, além da primeira.
export type CobrancaLida = {
  valor:      number
  vencimento: string          // 'YYYY-MM-DD'
  // Número impresso NESSA cobrança (ex.: '144431/2'). Sem ele, as contas criadas
  // ficariam com a mesma descrição, e duas parcelas viram, no Excel do contador,
  // duas linhas iguais — com cara de lançamento em duplicidade.
  documento:  string | null
}

export type BoletoLido = {
  valor:       number
  vencimento:  string          // 'YYYY-MM-DD'
  // Quem cobra, para efeito de reconhecer a compra: o "Beneficiário Final"
  // quando existir, senão o "Beneficiário".
  //
  // A diferença é a que decide se a trava anti-duplicata funciona. Boleto
  // cedido a banco ou fundo traz no campo "Beneficiário" o CESSIONÁRIO (ex.:
  // "MILAGRE FUNDO DE INVESTIMENTOS EM DIREITOS CREDITÓRIOS"), e o fornecedor
  // de verdade — o que está na nota fiscal — aparece embaixo como "Beneficiário
  // Final" ("UBE TERRA AGRICOLA PECAS E IMPLEMENTOS"). Usar o de cima faria
  // duas coisas ruins: a tela mostraria um nome que o dono não reconhece, e a
  // comparação com o fornecedor da nota nunca casaria, criando conta repetida.
  // Medido num boleto real do Ivan em 14/08/2026.
  beneficiario: string
  // O que estava impresso no campo "Beneficiário" quando ele é diferente do
  // final — ou seja, o banco/fundo que cobra. Vai para a observação da conta,
  // porque é o nome que vai aparecer no extrato bancário depois de pagar.
  cobradoPor: string | null
  // Número do documento/nota impresso no boleto, quando houver. Só serve para o
  // dono reconhecer a compra na tela — NÃO é usado para casar com a NF-e:
  // o mesmo número existe em fornecedores diferentes (ver a trava de duplicata
  // por número+CNPJ em nfeProcessor.ts).
  documento:   string | null
  // Quantas cobranças o documento traz. > 1 é carnê ou nota parcelada. Sem este
  // campo, um carnê de 12 parcelas virava 1 conta e 11 sumiam sem log, sem aviso
  // e sem nada na tela indicando a perda (achado do Apolo).
  //
  // É o que o documento DIZ ter, e pode ser maior que `1 + outrasCobrancas.length`:
  // cobrança que a IA não conseguiu ler com segurança fica de fora da lista, e a
  // tela precisa avisar a diferença em vez de fingir que leu tudo.
  totalDeCobrancas: number
  // As demais cobranças do documento (a primeira está em `valor`/`vencimento`),
  // cada uma já passada pelas MESMAS travas da primeira. Vazio num boleto comum.
  // O robô de e-mail ignora este campo de propósito: ninguém confere o que ele
  // grava, e ler vários valores sem conferência humana é o risco que a tela de
  // importação existe para cobrir.
  outrasCobrancas: CobrancaLida[]
}

// O resultado da leitura, com a distinção que decide se o e-mail pode ser
// marcado como lido: "não é boleto" é uma conclusão (o e-mail já foi tratado),
// "falha" é a ausência de conclusão (precisa voltar no próximo ciclo).
//
// Antes as duas devolviam `null` e o e-mail era marcado como lido de qualquer
// jeito — então uma instabilidade da API (529, resposta truncada) apagava o
// boleto para sempre, em silêncio. O caminho do XML nunca teve esse buraco:
// lá a exceção sobe e pula o messageFlagsAdd. Achado [alto] do Apolo.
export type ResultadoLeitura =
  | { status: 'boleto'; boleto: BoletoLido }
  | { status: 'nao-boleto' }
  | { status: 'falha'; motivo: string }

// O que a IA responde. `ehBoleto` vem PRIMEIRO de propósito: sem essa pergunta
// explícita, um PDF de nota (ou de propaganda do fornecedor) era respondido com
// números inventados para preencher o formato. Com ela, o modelo tem para onde
// dizer "isto não é boleto" em vez de chutar.
const SCHEMA = {
  type: 'object',
  properties: {
    ehBoleto: {
      type: 'boolean',
      description: 'true SOMENTE se o documento for um boleto bancário ou carnê de cobrança com valor e vencimento impressos. Nota fiscal (DANFE), recibo, propaganda ou comprovante de pagamento = false.',
    },
    valor: {
      type: ['number', 'null'],
      description: 'Valor do documento em reais, o que o pagador deve pagar. Use ponto decimal (1234.56). null se não for boleto ou o valor não estiver legível.',
    },
    vencimento: {
      type: ['string', 'null'],
      description: 'Data de vencimento no formato AAAA-MM-DD. Atenção: no boleto ela vem como DD/MM/AAAA. null se não for boleto ou a data não estiver legível.',
    },
    beneficiario: {
      type: ['string', 'null'],
      description: 'Nome do campo "Beneficiário" (quem recebe o dinheiro), como está impresso. null se não for boleto.',
    },
    beneficiarioFinal: {
      type: ['string', 'null'],
      description: 'Nome do campo "Beneficiário Final" ou "Sacador Avalista", quando existir. É o fornecedor de verdade nos boletos cedidos a banco ou fundo (FIDC/securitizadora). null quando o boleto não tiver esse campo.',
    },
    documento: {
      type: ['string', 'null'],
      description: 'Número do documento ou da nota fiscal impresso no boleto, se houver. null quando não houver.',
    },
    totalDeCobrancas: {
      type: ['integer', 'null'],
      description: 'Quantas cobranças distintas (parcelas) este documento contém no total. 1 para um boleto comum. Em carnê ou nota parcelada, o número total de parcelas impressas. Se for 1 ou não der para contar, responda 1. Os campos valor e vencimento devem ser sempre os da PRIMEIRA cobrança a vencer.',
    },
    outrasCobrancas: {
      type: 'array',
      description: 'As cobranças do documento ALÉM da primeira (a primeira já está em valor e vencimento), em ordem de vencimento, cada uma com os dados impressos NAQUELA cobrança. Lista vazia para boleto comum, ou quando as demais parcelas só são mencionadas e não aparecem impressas com valor e data. Nunca calcule, divida o total nem deduza datas: só o que está impresso.',
      items: {
        type: 'object',
        properties: {
          valor: {
            type: ['number', 'null'],
            description: 'Valor desta cobrança em reais, como impresso. Ponto decimal (1234.56).',
          },
          vencimento: {
            type: ['string', 'null'],
            description: 'Vencimento desta cobrança no formato AAAA-MM-DD (no papel vem como DD/MM/AAAA).',
          },
          documento: {
            type: ['string', 'null'],
            description: 'Número do documento impresso NESTA cobrança (ex.: 144431/2). null se não houver.',
          },
        },
        required: ['valor', 'vencimento', 'documento'],
        additionalProperties: false,
      },
    },
  },
  required: ['ehBoleto', 'valor', 'vencimento', 'beneficiario', 'beneficiarioFinal', 'documento', 'totalDeCobrancas', 'outrasCobrancas'],
  additionalProperties: false,
} as const

const INSTRUCAO =
  'Você está lendo um anexo de e-mail de um fornecedor agrícola. ' +
  'Diga se é um boleto de cobrança e, se for, extraia valor, vencimento e beneficiário exatamente como impressos. ' +
  'Não calcule, não estime e não complete o que estiver ilegível — devolva null no campo. ' +
  'Se houver mais de um valor, use o valor do documento (o que o pagador deve pagar), não juros, multa ou desconto. ' +
  'Se o documento for um carnê ou tiver várias cobranças, valor e vencimento são os da primeira a vencer, ' +
  'e as demais vão em outrasCobrancas, cada uma com o valor, o vencimento e o número do documento impressos nela. ' +
  'Só liste cobrança que aparece impressa com valor e data: não divida o total, não some meses, não deduza parcelas.'

// Recusa em vez de adivinhar. Um campo faltando aqui vira `null` no fim: quem
// chama trata como "não é boleto" e o anexo é ignorado, que é o resultado certo
// — um boleto pela metade seria pior que nenhum, porque pareceria completo.
// Exportada só para teste: é a única parte desta leitura que dá para provar sem
// gastar uma chamada de IA por asserção — e é justamente onde mora a decisão de
// aceitar ou recusar um boleto.
const nome = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null

// Teto de cobranças além da primeira. Casa com o `parcelas` máximo (60) da conta
// avulsa: nenhum carnê real passa disso, e o que passar é leitura estragada.
export const MAX_OUTRAS_COBRANCAS = 59

// As travas de dinheiro de UMA cobrança, as mesmas para a primeira e para todas as
// outras — se cada uma tivesse as suas, a 7ª parcela seria o caminho mais fácil
// para um valor ou uma data absurdos entrarem.
function validarCobranca(
  valor: unknown,
  vencimento: unknown,
  hojeISO: string,
): { valor: number; vencimento: string } | null {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) return null
  if (valor > VALOR_MAX) return null
  if (typeof vencimento !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) return null
  if (!dataExiste(vencimento)) return null

  const dias = diasEntre(hojeISO, vencimento)
  if (!(dias >= -DIAS_PASSADO_MAX && dias <= DIAS_FUTURO_MAX)) return null

  // Arredondado aqui, não no banco: a coluna é NUMERIC(12,2) e arredondaria
  // 642.226 para 642,23 por conta própria — um centavo de diferença entre o
  // que o log diz que foi lido e o que a tela mostra, que ninguém explicaria.
  return { valor: Math.round(valor * 100) / 100, vencimento }
}

// Cobrança que não passa nas travas é DESCARTADA, não derruba o boleto: a 1ª
// parcela pode estar perfeita e uma das outras mal lida. O descarte não é
// silencioso — `totalDeCobrancas` continua dizendo quantas o documento tem, e a
// tela mostra a diferença ("só 3 de 4 foram lidas"). Repetida (mesmo valor e
// vencimento, de outra ou da primeira) também sai: é a IA listando a mesma
// cobrança duas vezes, e criaria duas contas idênticas.
function lerOutrasCobrancas(
  bruto: unknown,
  primeira: { valor: number; vencimento: string },
  hojeISO: string,
): CobrancaLida[] {
  if (!Array.isArray(bruto)) return []

  const chave = (c: { valor: number; vencimento: string }) => `${c.valor}|${c.vencimento}`
  const vistas = new Set([chave(primeira)])
  const lidas: CobrancaLida[] = []

  for (const c of bruto) {
    const ok = validarCobranca(c?.valor, c?.vencimento, hojeISO)
    if (!ok || vistas.has(chave(ok))) continue
    vistas.add(chave(ok))
    lidas.push({ ...ok, documento: nome(c?.documento) })
    if (lidas.length >= MAX_OUTRAS_COBRANCAS) break
  }

  // Ordem de vencimento: é a ordem em que o carnê se paga e a que a tela mostra.
  return lidas.sort((a, b) => a.vencimento.localeCompare(b.vencimento))
}

export function validarBoletoLido(bruto: any, hojeISO: string): BoletoLido | null {
  // `=== true`, não apenas verdadeiro: com a string 'false' — que é verdadeira
  // em JavaScript — a checagem frouxa aceitaria como boleto um documento que o
  // modelo acabou de dizer que NÃO é.
  if (bruto?.ehBoleto !== true) return null

  const { beneficiario } = bruto

  const primeira = validarCobranca(bruto.valor, bruto.vencimento, hojeISO)
  if (!primeira) return null

  const outrasCobrancas = lerOutrasCobrancas(bruto.outrasCobrancas, primeira, hojeISO)

  return {
    valor: primeira.valor,
    vencimento: primeira.vencimento,
    // O FINAL manda quando existe: é o fornecedor da nota.
    beneficiario: nome(bruto.beneficiarioFinal) ?? nome(beneficiario) ?? 'Fornecedor não identificado',
    // Só preenche quando os dois existem E são diferentes — num boleto comum
    // não há cessão nenhuma para registrar.
    cobradoPor: nome(bruto.beneficiarioFinal) && nome(beneficiario) !== nome(bruto.beneficiarioFinal)
      ? nome(beneficiario)
      : null,
    documento: typeof bruto.documento === 'string' && bruto.documento.trim()
      ? bruto.documento.trim()
      : null,
    // Na dúvida, 1 — um número de parcelas mal lido não pode recusar um boleto
    // que tem valor e data válidos. O aviso de "tem mais parcelas" é um extra;
    // a conta em si é o que não pode se perder.
    //
    // Nunca MENOR que o que foi de fato lido: "tem 2 cobranças" ao lado de uma lista
    // de 3 seria a tela se contradizendo.
    totalDeCobrancas: Math.max(
      Number.isInteger(bruto.totalDeCobrancas) && bruto.totalDeCobrancas > 1
        ? bruto.totalDeCobrancas
        : 1,
      1 + outrasCobrancas.length,
    ),
    outrasCobrancas,
  }
}

// NUNCA estoura: quem chama está dentro do laço de e-mails, e um PDF estranho
// não pode derrubar o processamento dos outros anexos. Mas a diferença entre
// "concluí que não é boleto" e "não consegui concluir" vai no `status` — quem
// chama usa isso para decidir se o e-mail já pode ser marcado como lido.
export async function lerBoletoDoPdf(
  pdf: Buffer,
  nomeArquivo: string,
  hojeISO: string,
  anthropic: Anthropic,
): Promise<ResultadoLeitura> {
  if (pdf.length > LIMITE_MB * 1024 * 1024) {
    // Conclusão, não falha: um anexo desse tamanho não é boleto, e reprocessar
    // o e-mail para chegar à mesma conclusão amanhã não ajudaria ninguém.
    console.log(`[BoletoPDF] "${nomeArquivo}" tem ${(pdf.length / 1024 / 1024).toFixed(1)} MB — acima do limite, ignorado.`)
    return { status: 'nao-boleto' }
  }

  try {
    // `.create()`, não `.stream()`: o SDK só exige streaming quando o PRÓPRIO
    // SDK calcula que `max_tokens` PODE levar mais de 10 minutos
    // (3.600.000ms × max_tokens ÷ 128.000 > 600.000ms, ou seja, max_tokens >
    // ~21.333) — 1024 fica bem abaixo disso, então o guard-rail nunca dispara
    // aqui. Achado ao vivo em documentoPdf.ts (18/08/2026), que usa
    // `max_tokens: 32000` e caía nesse guard em todo PDF real — ver o
    // comentário lá para o caso que quebrou. Com 4096, continua bem abaixo.
    const resposta = await anthropic.messages.create({
      model:      MODELO,
      // Um carnê de dezenas de parcelas lista cada uma (~40 tokens cada). 4096 cobre as
      // 59 do teto e continua muito abaixo do limite em que o SDK exige streaming.
      max_tokens: 4096,
      // A leitura é curta e o formato é fechado pelo schema; pensar mais não
      // melhora nada aqui e só custa tempo e token em cima de cada anexo.
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          // O documento vem ANTES do texto: é a ordem recomendada pela API para
          // PDF, e o pedido lido depois do documento gera menos alucinação.
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.toString('base64') } },
          { type: 'text', text: INSTRUCAO },
        ],
      }],
    })

    // Uma recusa por política devolve 200 com stop_reason 'refusal' e conteúdo
    // vazio — ler content[0] direto quebraria. Não é erro: é anexo que não vamos
    // conseguir ler, mesmo caminho de "não é boleto".
    if (resposta.stop_reason === 'refusal') {
      // Conclusão: reler amanhã dá a mesma recusa.
      console.warn(`[BoletoPDF] Leitura de "${nomeArquivo}" recusada pelo modelo — ignorado.`)
      return { status: 'nao-boleto' }
    }

    // Resposta cortada no meio: o JSON vem truncado e a leitura é inútil. É
    // FALHA, não conclusão — o e-mail precisa voltar.
    if (resposta.stop_reason === 'max_tokens') {
      return { status: 'falha', motivo: 'resposta truncada (max_tokens)' }
    }

    const texto = resposta.content.find(b => b.type === 'text')
    if (!texto || texto.type !== 'text') {
      return { status: 'falha', motivo: 'resposta sem texto' }
    }

    const lido = validarBoletoLido(JSON.parse(texto.text), hojeISO)

    if (!lido) {
      console.log(`[BoletoPDF] "${nomeArquivo}" não é boleto (ou está ilegível) — ignorado.`)
      return { status: 'nao-boleto' }
    }

    return { status: 'boleto', boleto: lido }

  } catch (err) {
    // Não estoura (o laço de e-mails continua), mas devolve FALHA: erro de rede,
    // 529, chave inválida ou nome de modelo errado caem todos aqui. Marcado como
    // falha, o e-mail não vira lido e o boleto tem nova chance em 30 minutos.
    // Um nome de modelo errado, por exemplo, dá 404 em produção sem quebrar
    // nenhum teste — a suíte usa mock. Este caminho é a única rede.
    const motivo = err instanceof Error ? err.message : String(err)
    console.error(`[BoletoPDF] Falha ao ler "${nomeArquivo}":`, motivo)
    return { status: 'falha', motivo }
  }
}

/**
 * Uma conta por cobrança, cada uma como um BoletoLido de cobrança única.
 *
 * O NÚMERO DO DOCUMENTO diferencia as contas. A IA costuma ler '144431/1',
 * '144431/2'...; quando uma cobrança não traz o seu (ou repete o da primeira), o
 * número da parcela entra no lugar — sem isso as quatro contas ficariam com a
 * mesma descrição, e no Excel do contador parecem lançamento duplicado.
 */
export function expandirCobrancas(b: BoletoLido): BoletoLido[] {
  const outras = b.outrasCobrancas ?? []
  if (outras.length === 0) return [b]

  const total = Math.max(b.totalDeCobrancas, outras.length + 1)
  const documentoDa = (indice: number, impresso: string | null): string => {
    if (impresso && impresso !== b.documento) return impresso
    return b.documento ? `${b.documento} (${indice + 1}/${total})` : `parcela ${indice + 1}/${total}`
  }

  return [
    { ...b, outrasCobrancas: [], documento: b.documento ?? `parcela 1/${total}` },
    ...outras.map((c, i) => ({
      ...b,
      valor: c.valor,
      vencimento: c.vencimento,
      documento: documentoDa(i + 1, c.documento),
      outrasCobrancas: [],
    })),
  ]
}
