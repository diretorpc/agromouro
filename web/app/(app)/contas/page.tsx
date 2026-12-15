'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  CalendarClock, AlertTriangle, Clock, Plus, CalendarCheck, Wallet, Download,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Combobox } from '@/components/ui/combobox'
import { api } from '@/lib/api'
import { useFazenda } from '@/context/fazenda-context'
import { baixarBlob } from '@/lib/xlsx'
import { gerarLivroCaixa } from '@/lib/xlsx-livro-caixa'
import { CATEGORIAS_CONTAS_A_PAGAR } from '@/lib/centro-custo'
import type { ResultadoGravarDocumento } from '@/lib/types'
import { DialogoImportar } from '../controle/components/dialogo-importar'
import { DialogoImportarBoleto } from './dialogo-importar-boleto'
import { FormularioContaFixa } from './formulario-conta-fixa'
import { FormularioContaAvulsa } from './formulario-conta-avulsa'
import { DialogoVencimento } from './dialogo-vencimento'
import { ListaContas, fmtBRL, fmtDate, type SortColuna } from './lista-contas'
import { ENCERRADAS, PREFIXO_CONFERIR, type Conta, type ContaAPI, type FormaPagamento, type Propriedade } from './tipos'
import {
  contaBateFiltro, contaBateMes, contaBateTipo, mesDaConta, FILTROS, FILTROS_TIPO,
  type FiltroStatus, type FiltroTipo,
} from './filtros'
import { hojeISO, diasEntre, labelMes } from './datas'
import {
  avisosDoArquivo, contasExportaveis, linhasLivroCaixa, nomeArquivoExport, pareceTruncado,
} from './exportar'

// ─── Cálculo dos três números (task-9-brief.md, verbatim — não alterar) ───────
// Erra calada se mexido: um total que soma confirmado + estimado vira um
// número que mente sem avisar. Ver brief da Task 9.

export function calcularTotais(contas: Conta[], hoje: string) {
  let semanaConfirmado = 0, semanaEstimado = 0
  let atrasadoTotal = 0, atrasadoQtd = 0, aguardandoQtd = 0

  for (const c of contas) {
    // Conta sem vencimento não entra em nenhum dos três números: não há data
    // para dizer se está atrasada nem se vence esta semana. Ela é cobrada pelo
    // filtro próprio e pelo aviso diário, não por um total que mentiria.
    if (!c.vencimento) continue

    if (ENCERRADAS.has(c.status)) continue

    const dias  = diasEntre(hoje, c.vencimento)
    const valor = c.valor ?? 0

    if (dias < 0) { atrasadoTotal += valor; atrasadoQtd++; continue }

    if (c.status === 'aguardando') aguardandoQtd++

    // "esta semana" = de hoje até 7 dias à frente
    if (dias <= 7) {
      // NUNCA somar estimativa com valor real num número só:
      // um número que mistura chute com fato mente sem avisar.
      if (c.valor_estimado) semanaEstimado += valor
      else                  semanaConfirmado += valor
    }
  }

  return { semanaConfirmado, semanaEstimado, atrasadoTotal, atrasadoQtd, aguardandoQtd }
}

// ─── Card "Próximo vencimento do mês" ──────────────────────────────────────
// Sempre o mês REAL de hoje, de propósito — não olha os filtros da tela (pedido
// do Matheus, 18/08/2026): é "o que vem por aí", não "o que estou filtrando".
// Só entre hoje e o fim do mês; vencimento passado é "Atrasado" (card ao lado),
// não "próximo". Sem essa exclusão uma conta atrasada de dia 2 apareceria como
// "próxima" no dia 28 do mesmo mês.
export function proximoVencimentoDoMes(contas: Conta[], hoje: string): Conta | null {
  const mesAtual = hoje.slice(0, 7)
  let proxima: Conta | null = null
  for (const c of contas) {
    if (ENCERRADAS.has(c.status)) continue
    if (!c.vencimento) continue
    if (c.vencimento.slice(0, 7) !== mesAtual) continue
    if (diasEntre(hoje, c.vencimento) < 0) continue
    if (!proxima || c.vencimento < proxima.vencimento!) proxima = c
  }
  return proxima
}

// ─── Card "Total de contas pagas" ──────────────────────────────────────────
// Reage só ao filtro de MÊS da tela (não ao de status nem ao de tipo — decisão
// do Matheus, 18/08/2026): troca o seletor de mês e o card mostra o total pago
// naquele mês. Mês é sobre `vencimento` quando existe, mesma convenção do resto
// da tela (contaBateMes) — não `data_pagamento`, pra uma conta de agosto paga em
// setembro continuar contando como "de agosto". MAS conta sem vencimento (caso
// real: boleto de nota sem data — ver gravarBoletoPdf.ts, ou marcada "Já foi
// paga" direto do card "Falta vencimento") cai pra `data_pagamento` — achado do
// Apolo, 18/08/2026: sem este fallback ela não entra em NENHUM mês (só aparece
// filtrando "todos os meses", que não é o padrão da tela) e o card escondia
// dinheiro pago de verdade.
export function totalPagoNoMes(contas: ContaAPI[], filtroMes: string): { total: number; qtd: number } {
  const pagas = contas.filter(c => c.status === 'paga'
    && (filtroMes === 'todos' || (c.vencimento ?? c.data_pagamento ?? '').startsWith(filtroMes)))
  return { total: pagas.reduce((s, c) => s + (c.valor ?? 0), 0), qtd: pagas.length }
}

// ─── Tipos da página ────────────────────────────────────────────────────────

// Quem entra na lista mora em `filtros.ts` desde 31/08/2026: a planilha
// precisa DESCREVER esse recorte por escrito, e regra copiada à mão de um
// `.tsx` (que teste nenhum importa) já divergiu do texto no dia em que nasceu.

// Ordena o RESTO da lista (abaixo do grupo "sem data" fixo no topo — ver
// contasFiltradas). Não decide sozinha quem fica em cima; isso continua sendo
// só a regra de "sem data sobe" em contasFiltradas.
function compararContasPorColuna(a: ContaAPI, b: ContaAPI, coluna: SortColuna, direcao: 'asc' | 'desc'): number {
  let cmp = 0
  switch (coluna) {
    case 'fornecedor': cmp = (a.fornecedor ?? '').localeCompare(b.fornecedor ?? ''); break
    case 'descricao':  cmp = a.descricao.localeCompare(b.descricao); break
    case 'vencimento': cmp = (a.vencimento ?? '').localeCompare(b.vencimento ?? ''); break
    case 'valor':      cmp = (a.valor ?? 0) - (b.valor ?? 0); break
    case 'categoria':  cmp = (a.categoria ?? 'Sem categoria').localeCompare(b.categoria ?? 'Sem categoria'); break
    case 'propriedade': cmp = (a.propriedade ?? '').localeCompare(b.propriedade ?? ''); break
    case 'forma_pagamento': cmp = (a.forma_pagamento ?? '').localeCompare(b.forma_pagamento ?? ''); break
  }
  return direcao === 'asc' ? cmp : -cmp
}

// ─── Formulários auxiliares (estado local dos diálogos) ───────────────────────

type PagamentoForm = { data_pagamento: string; valor_pago: string }

// Edição completa da conta (descrição, fornecedor, categoria, valor, vencimento)
// — pedido do Matheus, 18/08/2026: sem gate de status, mesma razão do antigo
// "Editar categoria" que este dialog substitui (conta paga com dado errado
// também precisa de conserto). `valor` e `vencimento` ficam como texto no form
// e só viram number/ISO na hora de montar o PATCH — mesmo padrão do resto do
// arquivo (ver PagamentoForm/handleMarcarPaga).
type EditContaForm = { descricao: string; fornecedor: string; categoria: string; valor: string; vencimento: string }
const EDIT_FORM_VAZIO: EditContaForm = { descricao: '', fornecedor: '', categoria: '', valor: '', vencimento: '' }

export default function ContasPage() {
  const [contas, setContas]           = useState<ContaAPI[]>([])
  const [loading, setLoading]         = useState(true)
  const [erroCarregar, setErroCarregar] = useState<string | null>(null)
  const [filtro, setFiltro]           = useState<FiltroStatus>('todas')
  const [filtroTipo, setFiltroTipo]   = useState<FiltroTipo>('todos')
  const [filtroMes, setFiltroMes]     = useState(() => hojeISO().slice(0, 7))
  const [sortColuna, setSortColuna]   = useState<SortColuna>('vencimento')
  const [sortDirecao, setSortDirecao] = useState<'asc' | 'desc'>('asc')
  const [visivelCount, setVisivelCount] = useState(50)
  const [salvando, setSalvando]       = useState(false)
  const [exportando, setExportando]   = useState(false)
  const [erroExport, setErroExport]   = useState<string | null>(null)
  const { fazendaAtiva }              = useFazenda()

  function handleSort(coluna: SortColuna) {
    if (coluna === sortColuna) {
      setSortDirecao(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setSortColuna(coluna)
      setSortDirecao('asc')
    }
  }

  const [valorDialog, setValorDialog] = useState<ContaAPI | null>(null)
  const [valorInput, setValorInput]   = useState('')
  const [valorErro, setValorErro]     = useState<string | null>(null)

  const [editDialog, setEditDialog] = useState<ContaAPI | null>(null)
  const [editForm, setEditForm]     = useState<EditContaForm>(EDIT_FORM_VAZIO)
  const [editErro, setEditErro]     = useState<string | null>(null)

  const [pagarDialog, setPagarDialog] = useState<ContaAPI | null>(null)
  const [pagarForm, setPagarForm]     = useState<PagamentoForm>({ data_pagamento: '', valor_pago: '' })
  const [pagarErro, setPagarErro]     = useState<string | null>(null)

  const [dispensarDialog, setDispensarDialog] = useState<ContaAPI | null>(null)
  const [dispensarErro, setDispensarErro]     = useState<string | null>(null)

  const [desfazerDialog, setDesfazerDialog] = useState<ContaAPI | null>(null)
  const [desfazerErro, setDesfazerErro]     = useState<string | null>(null)

  const [novaFixaOpen, setNovaFixaOpen]     = useState(false)
  const [novaAvulsaOpen, setNovaAvulsaOpen] = useState(false)

  const [dataDialog, setDataDialog] = useState<ContaAPI | null>(null)

  async function load() {
    setErroCarregar(null)
    try {
      const data = await api.get<ContaAPI[]>('/contas')
      setContas(data)
    } catch (err) {
      console.error('[Contas] Erro ao carregar:', err)
      setErroCarregar('Não foi possível carregar as contas. Tente novamente em instantes.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  // Marcar propriedade (MG/TJ/MT) e forma de pagamento (PIX/BOLETO/TED) na própria
  // tabela. Os dois handlers seguem a mesma regra: gravam na hora e atualizam SÓ
  // aquela linha em memória — recarregar a lista inteira a cada clique faria a
  // tabela piscar e perder a posição de rolagem de quem está marcando 200 contas
  // seguidas. Se a gravação falhar, a linha volta ao valor anterior: tela que
  // mostra "TJ" ou "PIX" sem ter gravado engana quem exporta depois.
  const [erroPropriedade, setErroPropriedade] = useState<string | null>(null)
  const [erroForma, setErroForma] = useState<string | null>(null)

  async function handleAlterarPropriedade(conta: ContaAPI, propriedade: Propriedade | null) {
    if (conta.propriedade === propriedade) return
    setErroPropriedade(null)
    const anterior = conta.propriedade
    setContas(cs => cs.map(c => c.id === conta.id ? { ...c, propriedade } : c))
    try {
      await api.patch(`/contas/${conta.id}`, { propriedade })
    } catch (err) {
      console.error('[Contas] Erro ao gravar propriedade:', { contaId: conta.id, propriedade, err })
      setContas(cs => cs.map(c => c.id === conta.id ? { ...c, propriedade: anterior } : c))
      setErroPropriedade('Não foi possível gravar a propriedade (MG/TJ/MT) nessa conta. Tente novamente.')
    }
  }

  async function handleAlterarFormaPagamento(conta: ContaAPI, forma_pagamento: FormaPagamento | null) {
    if (conta.forma_pagamento === forma_pagamento) return
    setErroForma(null)
    const anterior = conta.forma_pagamento
    setContas(cs => cs.map(c => c.id === conta.id ? { ...c, forma_pagamento } : c))
    try {
      await api.patch(`/contas/${conta.id}`, { forma_pagamento })
    } catch (err) {
      console.error('[Contas] Erro ao gravar forma de pagamento:', { contaId: conta.id, forma_pagamento, err })
      setContas(cs => cs.map(c => c.id === conta.id ? { ...c, forma_pagamento: anterior } : c))
      setErroForma('Não foi possível gravar a forma de pagamento (PIX/BOLETO/TED) nessa conta. Tente novamente.')
    }
  }

  // Mesmo endpoint que a aba Controle usa (POST /controle/documentos) — não
  // criar rota nova aqui. Dois caminhos para o mesmo arquivo é como uma trava
  // de dedupe deixa de valer de um dos lados. O servidor decide pelo TIPO
  // lido do PDF se é contrato (vira conta a pagar) ou extrato (vira itens em
  // Controle, sem conta) — a tela só mostra o que o servidor decidiu.
  async function importarContrato(pdf: File): Promise<ResultadoGravarDocumento> {
    const arquivo = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      // readAsDataURL devolve "data:application/pdf;base64,XXXX" — a API
      // espera só o base64 puro.
      reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '')
      reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'))
      reader.readAsDataURL(pdf)
    })

    const resultado = await api.post<ResultadoGravarDocumento>('/controle/documentos', {
      arquivo,
      nomeArquivo: pdf.name,
    })

    // Recarrega a lista: a conta recém-criada precisa aparecer sem F5.
    if (resultado.status === 'gravado') await load()

    return resultado
  }

  // O aviso do WhatsApp manda /contas?filtro=sem-vencimento — a tela já abre filtrada.
  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get('filtro')
    if (f && FILTROS.some(o => o.value === f)) setFiltro(f as FiltroStatus)
  }, [])

  // Reset paginação ao trocar filtro de status, tipo ou mês
  useEffect(() => { setVisivelCount(50) }, [filtro, filtroTipo, filtroMes])

  const hoje = hojeISO()
  const totais = calcularTotais(contas, hoje)
  const proximaConta = proximoVencimentoDoMes(contas, hoje)
  const pagoNoMes = totalPagoNoMes(contas, filtroMes)

  // `mesDaConta` e não `c.vencimento`: o filtro joga a conta encerrada sem
  // vencimento no mês do PAGAMENTO, e um seletor montado só por vencimento
  // deixaria esse mês de fora — a conta existiria apenas em "Todos os meses",
  // sem nada avisando que ela está lá.
  const meses = Array.from(
    new Set([
      hoje.slice(0, 7),
      ...contas.map(mesDaConta).filter((m): m is string => m !== null),
    ])
  ).sort((a, b) => b.localeCompare(a))

  // Sugestão pro campo Categoria dos formulários: a lista oficial (a mesma que
  // o Financeiro usa pros itens de nota fiscal) + o que já foi digitado em
  // alguma conta antes. Escolher uma da lista oficial evita que "Manutenção"
  // digitado aqui vire uma categoria diferente de 'manutencao' vindo de nota
  // fiscal — o campo continua texto livre, isto é só sugestão, não trava.
  const categoriasExistentes = useMemo(() => Array.from(
    new Set([
      ...CATEGORIAS_CONTAS_A_PAGAR.map(c => c.label),
      ...contas.map(c => c.categoria).filter((c): c is string => !!c && c.trim() !== ''),
    ])
  ).sort((a, b) => a.localeCompare(b, 'pt-BR')), [contas])

  const contasFiltradas = contas
    .filter(c => contaBateTipo(c, filtroTipo) && contaBateFiltro(c, filtro, hoje, filtroMes) && contaBateMes(c, filtroMes, hoje))
    // Conta sem data sobe para o topo: é a única que exige ação do Matheus
    // para o sistema voltar a funcionar sozinho. Enterrada no meio da lista,
    // ela some — e é justamente a que o sistema não consegue vigiar.
    .sort((a, b) => {
      const aSemData = !a.vencimento && !ENCERRADAS.has(a.status)
      const bSemData = !b.vencimento && !ENCERRADAS.has(b.status)
      if (aSemData !== bSemData) return aSemData ? -1 : 1
      return compararContasPorColuna(a, b, sortColuna, sortDirecao)
    })

  const contasExibidas = contasFiltradas.slice(0, visivelCount)

  // Suspeita de lista cortada. Precisa aparecer na TELA, e não só no nome do
  // arquivo: o nome some no primeiro "salvar como" e os KPIs acima continuariam
  // somando dados incompletos sem dizer nada.
  const listaTruncada = pareceTruncado(contas.length)

  // O que o arquivo REALMENTE leva, e o que ele deixa de fora ou distorce.
  //
  // O formato do livro caixa não tem rodapé, coluna de status nem crachá — não
  // sobrou lugar DENTRO do arquivo para dizer que uma conta é palpite, que
  // outra foi dispensada ou que uma terceira ainda não foi paga. Estes avisos
  // são o último ponto antes do arquivo virar anexo de e-mail.
  //
  // O TEXTO deles mora em `exportar.ts`, com teste, e não solto aqui: `web/`
  // não tem teste de render (vitest em ambiente `node`, sem jsdom), então um
  // refactor de layout apagaria estes parágrafos com a suíte inteira verde.
  // Achado 6 do Apolo.
  const contasNoArquivo = contasExportaveis(contasFiltradas)
  const avisosExport = avisosDoArquivo({
    contasFiltradas,
    contasCarregadas: contas,
    filtroStatus: filtro,
    filtroTipo,
    filtroMes,
    hoje,
  })

  // ─── Exportar para Excel ─────────────────────────────────────────────────

  // Exporta o que está NA TELA — os mesmos filtros de status, tipo e mês. Duas
  // telas mostrando números diferentes do "mesmo" relatório é confusão
  // garantida na hora de conferir gasto.
  //
  // `contasFiltradas`, não `contasExibidas`: a tela pagina de 50 em 50, e um
  // arquivo com as 50 primeiras de 180 contas seria um relatório errado sem
  // avisar que é.
  async function handleExportar() {
    // `contasNoArquivo`, não `contasFiltradas`: com todas as contas do recorte
    // estimadas, o filtro acha coisa e o arquivo sairia vazio.
    if (contasNoArquivo.length === 0) return
    setExportando(true)
    setErroExport(null)
    try {
      const fazenda = fazendaAtiva?.codigo ?? null
      const blob = await gerarLivroCaixa(linhasLivroCaixa(contasFiltradas, fazenda))
      baixarBlob(blob, nomeArquivoExport({
        filtroStatus: filtro,
        filtroTipo,
        filtroMes,
        fazenda,
        parcial: listaTruncada,
      }))
    } catch (err) {
      // Sem este log, a falha mais provável em campo — o pedaço do jszip não
      // baixar numa conexão ruim — vira "Tente novamente" para sempre, e
      // tentar de novo refaz o mesmo download que falhou. Ninguém diagnostica
      // isso por telefone.
      console.error('[Contas] Erro ao gerar planilha:', err)
      // "Tente novamente" é resposta certa pro jszip não baixar numa conexão
      // ruim, e resposta ERRADA pro defeito de configuração da planilha: esse
      // vai falhar igual na segunda, na terceira e na centésima tentativa.
      const defeitoDeCodigo = err instanceof Error
        && (err.message.includes('exportar.ts') || err.message.includes('xlsx-livro-caixa.ts'))
      setErroExport(defeitoDeCodigo
        ? 'A planilha está mal configurada e não pode ser gerada. Avise o suporte — tentar de novo não resolve.'
        : 'Erro ao gerar a planilha. Tente novamente.')
    } finally {
      setExportando(false)
    }
  }

  // ─── Ações: registrar valor real ─────────────────────────────────────────

  function abrirValorDialog(conta: ContaAPI) {
    setValorInput(conta.valor !== null ? String(conta.valor) : '')
    setValorErro(null)
    setValorDialog(conta)
  }

  async function handleRegistrarValor() {
    if (!valorDialog) return
    const valorNum = parseFloat(valorInput)
    if (isNaN(valorNum) || valorNum < 0) { setValorErro('Informe um valor válido.'); return }
    setSalvando(true)
    setValorErro(null)
    try {
      await api.patch(`/contas/${valorDialog.id}`, { valor: valorNum })
      setValorDialog(null)
      await load()
    } catch (err) {
      console.error('[Contas] Erro ao registrar valor:', err)
      setValorErro('Não foi possível salvar o valor. Tente novamente.')
    } finally {
      setSalvando(false)
    }
  }

  // ─── Ações: editar conta (descrição, fornecedor, categoria, valor, vencimento) ──
  // Sem gate de status: conta paga com dado errado (ex: boleto que chegou do
  // email como "Insumos" quando era "Combustível") também precisa de conserto
  // — pedido do Matheus, 18/08/2026. Corrige só a conta; o lançamento que ela
  // JÁ criou no Financeiro (se paga) não muda sozinho — é gravado à parte no
  // momento do pagamento (ver montarLancamento em pagamento.ts) e precisa ser
  // corrigido lá também (aviso no dialog abaixo).

  function abrirEditDialog(conta: ContaAPI) {
    setEditForm({
      descricao:  conta.descricao,
      fornecedor: conta.fornecedor ?? '',
      categoria:  conta.categoria ?? '',
      valor:      conta.valor !== null ? String(conta.valor) : '',
      vencimento: conta.vencimento ?? '',
    })
    setEditErro(null)
    setEditDialog(conta)
  }

  async function handleEditarConta() {
    if (!editDialog) return
    if (!editForm.descricao.trim()) { setEditErro('A descrição não pode ficar vazia.'); return }
    let valorNum: number | undefined
    if (editForm.valor.trim() !== '') {
      valorNum = parseFloat(editForm.valor)
      if (isNaN(valorNum) || valorNum < 0) { setEditErro('Informe um valor válido.'); return }
    }
    setSalvando(true)
    setEditErro(null)
    try {
      await api.patch(`/contas/${editDialog.id}`, {
        descricao:  editForm.descricao.trim(),
        fornecedor: editForm.fornecedor.trim() || null,
        categoria:  editForm.categoria.trim() || null,
        ...(valorNum !== undefined ? { valor: valorNum } : {}),
        ...(editForm.vencimento ? { vencimento: editForm.vencimento } : {}),
      })
      setEditDialog(null)
      await load()
    } catch (err) {
      console.error('[Contas] Erro ao editar conta:', err)
      setEditErro('Não foi possível salvar. Tente novamente.')
    } finally {
      setSalvando(false)
    }
  }

  // ─── Ações: marcar como paga ─────────────────────────────────────────────

  function abrirPagarDialog(conta: ContaAPI) {
    setPagarForm({
      data_pagamento: hojeISO(),
      valor_pago: conta.valor !== null ? String(conta.valor) : '',
    })
    setPagarErro(null)
    setPagarDialog(conta)
  }

  async function handleMarcarPaga() {
    if (!pagarDialog) return
    const valorNum = parseFloat(pagarForm.valor_pago)
    if (isNaN(valorNum) || valorNum < 0) { setPagarErro('Informe o valor pago.'); return }
    if (!pagarForm.data_pagamento) { setPagarErro('Informe a data do pagamento.'); return }
    setSalvando(true)
    setPagarErro(null)
    try {
      await api.post(`/contas/${pagarDialog.id}/pagar`, {
        data_pagamento: pagarForm.data_pagamento,
        valor_pago: valorNum,
      })
      setPagarDialog(null)
      await load()
    } catch (err) {
      console.error('[Contas] Erro ao marcar como paga:', err)
      setPagarErro('Não foi possível registrar o pagamento. Tente novamente.')
    } finally {
      setSalvando(false)
    }
  }

  // ─── Ações: desfazer pagamento ───────────────────────────────────────────
  // Sem esta ação, pagamento digitado com valor errado é definitivo para quem
  // não sabe rodar SQL — e ele já criou um lançamento no Financeiro.

  function abrirDesfazerDialog(conta: ContaAPI) {
    setDesfazerErro(null)
    setDesfazerDialog(conta)
  }

  async function handleDesfazerPagamento() {
    if (!desfazerDialog) return
    setSalvando(true)
    setDesfazerErro(null)
    try {
      await api.post(`/contas/${desfazerDialog.id}/desfazer-pagamento`, {})
      setDesfazerDialog(null)
      await load()
    } catch (err) {
      console.error('[Contas] Erro ao desfazer pagamento:', err)
      setDesfazerErro('Não foi possível desfazer o pagamento. Tente novamente.')
    } finally {
      setSalvando(false)
    }
  }

  // ─── Ações: dispensar ────────────────────────────────────────────────────

  function abrirDispensarDialog(conta: ContaAPI) {
    setDispensarErro(null)
    setDispensarDialog(conta)
  }

  async function handleDispensar() {
    if (!dispensarDialog) return
    setSalvando(true)
    setDispensarErro(null)
    try {
      await api.post(`/contas/${dispensarDialog.id}/dispensar`, {})
      setDispensarDialog(null)
      await load()
    } catch (err) {
      console.error('[Contas] Erro ao dispensar:', err)
      setDispensarErro('Não foi possível dispensar esta conta. Tente novamente.')
    } finally {
      setSalvando(false)
    }
  }

  if (loading) return <PageSkeleton />

  if (erroCarregar) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="py-14 text-center">
            <AlertTriangle className="h-10 w-10 mx-auto text-red-500 mb-3" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground mb-1">{erroCarregar}</p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => { setLoading(true); load() }}
            >
              Tentar novamente
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Contas a Pagar</h1>
          <p className="text-sm text-muted-foreground mt-1 font-medium">O que a fazenda deve e quando vence</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {/* `mostrarAvisoDeExtrato` só AQUI (Important 5, 23/08/2026): quem
              sobe um PDF nesta aba está esperando uma conta a pagar, então
              "isto é um extrato, nenhuma conta foi criada" é a resposta à
              pergunta dele. Na aba Controle o mesmo aviso apareceria em toda
              importação normal e treinaria o dono a ignorar o âmbar. */}
          <DialogoImportar onImportar={importarContrato} titulo="Importar contrato (PDF)" mostrarAvisoDeExtrato />
          {/* Separado do "Importar contrato" de propósito: aquele lê um
              documento e DECIDE no servidor o que ele é; este tem uma pergunta
              própria que só o dono responde — a qual nota o boleto pertence.
              Juntar os dois num botão só esconderia essa pergunta. */}
          <DialogoImportarBoleto onGravado={load} />
          <Button
            size="sm"
            variant="outline"
            onClick={handleExportar}
            // Espera a fazenda carregar: exportar antes disso geraria um
            // arquivo SEM o código da fazenda no nome, indistinguível do de
            // outra propriedade na pasta de Downloads.
            disabled={exportando || contasNoArquivo.length === 0 || !fazendaAtiva}
            title={
              contasNoArquivo.length === 0
                ? (contasFiltradas.length > 0
                    ? 'Nenhuma conta deste recorte entra no arquivo — veja o aviso abaixo'
                    : 'Nada para exportar com os filtros atuais')
                : `Baixar ${contasNoArquivo.length} pagamentos em Excel (formato livro caixa)`
            }
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {exportando ? 'Gerando…' : 'Exportar Excel'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setNovaAvulsaOpen(true)}>
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Nova conta avulsa
          </Button>
          <Button size="sm" onClick={() => setNovaFixaOpen(true)}>
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Nova conta fixa
          </Button>
        </div>
      </div>

      {listaTruncada && (
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          A lista carregou <strong>{contas.length.toLocaleString('pt-BR')}</strong> contas — um número
          redondo, que costuma significar consulta cortada no limite.{' '}
          <strong>Pode haver contas de fora</strong> dos totais acima e do arquivo exportado.
        </p>
      )}

      {/* O único lugar onde ainda dá para dizer que o arquivo não leva tudo —
          ou que leva coisa que ainda não virou dinheiro. As frases vêm de
          `avisosDoArquivo`, que tem teste; aqui só a moldura. */}
      {avisosExport.map(aviso => (
        <p
          key={aviso}
          className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2"
        >
          {aviso}
        </p>
      ))}

      {erroPropriedade && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
          {erroPropriedade}
        </p>
      )}

      {erroForma && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
          {erroForma}
        </p>
      )}

      {erroExport && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
          {erroExport}
        </p>
      )}

      {/* ── KPIs ── */}
      <div className="space-y-4">
        <p className="text-sm font-semibold text-muted-foreground">Resumo geral</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <CalendarClock className="h-4 w-4" />Vence esta semana
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold tabular-nums">{fmtBRL(totais.semanaConfirmado)}</p>
              <p className="text-xs text-muted-foreground mt-0.5">confirmado</p>
              <p className="text-base font-semibold text-amber-600 tabular-nums mt-2">
                + {fmtBRL(totais.semanaEstimado)}
              </p>
              <p className="text-xs text-amber-600/80">estimado</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <AlertTriangle className="h-4 w-4" />Atrasado
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-red-600 tabular-nums">{fmtBRL(totais.atrasadoTotal)}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {totais.atrasadoQtd} {totais.atrasadoQtd === 1 ? 'conta atrasada' : 'contas atrasadas'}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Clock className="h-4 w-4" />Aguardando
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold tabular-nums">{totais.aguardandoQtd}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {totais.aguardandoQtd === 1 ? 'conta sem valor confirmado' : 'contas sem valor confirmado'}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <CalendarCheck className="h-4 w-4" />Próximo vencimento
              </CardTitle>
            </CardHeader>
            <CardContent>
              {proximaConta ? (
                <>
                  <p className="text-2xl font-bold tabular-nums">{fmtDate(proximaConta.vencimento!)}</p>
                  <p className="text-sm font-medium text-foreground mt-1 truncate" title={proximaConta.fornecedor ?? proximaConta.descricao}>
                    {proximaConta.fornecedor ?? proximaConta.descricao}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {proximaConta.valor !== null ? fmtBRL(proximaConta.valor) : 'valor não informado'}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground py-2">Nenhum vencimento este mês</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Wallet className="h-4 w-4" />Total de contas pagas
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-green-600 tabular-nums">{fmtBRL(pagoNoMes.total)}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {pagoNoMes.qtd} {pagoNoMes.qtd === 1 ? 'conta paga' : 'contas pagas'} — {filtroMes === 'todos' ? 'todos os meses' : labelMes(filtroMes)}
              </p>
              {/* O botão "Exportar Excel" fica a dois centímetros daqui, e o
                  total da planilha respeita TODOS os filtros da tela. Este card
                  respeita só o de mês (decisão de 18/08/2026). Sem esta linha,
                  os dois números discordam e ninguém sabe qual está certo. */}
              <p className="text-xs text-muted-foreground/70 mt-1">
                mostra sempre só as pagas, qualquer que seja o filtro de status ou tipo
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      <Separator />

      {/* ── Lista ── */}
      <Card>
        <CardHeader className="space-y-3">
          <CardTitle className="text-base">
            Contas
            <span className="text-xs font-normal text-muted-foreground ml-2">
              {contasFiltradas.length} de {contas.length}
            </span>
          </CardTitle>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <Select value={filtroTipo} onValueChange={v => setFiltroTipo((v ?? 'todos') as FiltroTipo)}>
                <SelectTrigger className="w-44 h-9 text-sm">
                  <SelectValue>{FILTROS_TIPO.find(o => o.value === filtroTipo)?.label}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {FILTROS_TIPO.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={filtroMes} onValueChange={v => setFiltroMes(v ?? 'todos')}>
                <SelectTrigger className="w-44 h-9 text-sm">
                  <SelectValue>
                    {filtroMes === 'todos' ? 'Todos os meses' : labelMes(filtroMes)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os meses</SelectItem>
                  {meses.map(m => (
                    <SelectItem key={m} value={m}>{labelMes(m)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap gap-2">
              {FILTROS.map(o => {
                const n = contas.filter(c => contaBateTipo(c, filtroTipo) && contaBateFiltro(c, o.value, hoje, filtroMes) && contaBateMes(c, filtroMes, hoje)).length
                return (
                  <Button
                    key={o.value}
                    size="sm"
                    variant={filtro === o.value ? 'default' : 'outline'}
                    onClick={() => setFiltro(o.value)}
                  >
                    {o.label}{n > 0 ? ` (${n})` : ''}
                  </Button>
                )
              })}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <ListaContas
            contas={contasExibidas}
            hoje={hoje}
            onPagar={abrirPagarDialog}
            onDispensar={abrirDispensarDialog}
            onDesfazer={abrirDesfazerDialog}
            onEditarValor={abrirValorDialog}
            onEditar={abrirEditDialog}
            onInformarData={setDataDialog}
            onAlterarPropriedade={handleAlterarPropriedade}
            onAlterarFormaPagamento={handleAlterarFormaPagamento}
            sortColuna={sortColuna}
            sortDirecao={sortDirecao}
            onSort={handleSort}
          />
          {contasFiltradas.length > visivelCount && (
            <div className="text-center py-3 border-t">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setVisivelCount(c => c + 50)}
              >
                Carregar mais {Math.min(50, contasFiltradas.length - visivelCount)}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Dialog: registrar valor real ── */}
      <Dialog open={!!valorDialog} onOpenChange={open => { if (!open) { setValorDialog(null); setValorErro(null) } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Registrar valor real</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{valorDialog?.descricao}</span>
            {valorDialog?.fornecedor && <> — {valorDialog.fornecedor}</>}
          </p>
          <div className="space-y-1.5">
            <Label>Valor (R$)</Label>
            <Input
              type="number" min="0" step="0.01" placeholder="0,00"
              value={valorInput}
              onChange={e => setValorInput(e.target.value)}
            />
          </div>
          {valorErro && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{valorErro}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setValorDialog(null)}>Cancelar</Button>
            <Button onClick={handleRegistrarValor} disabled={salvando || !valorInput}>
              {salvando ? 'Salvando…' : 'Salvar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: editar conta ── */}
      <Dialog open={!!editDialog} onOpenChange={open => { if (!open) { setEditDialog(null); setEditErro(null) } }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Editar conta</DialogTitle></DialogHeader>
          {/* Boleto de nota fiscal: valor/vencimento/fornecedor vieram do XML ou
              do PDF do boleto. O sistema usa esses 3 campos pra reconhecer "já
              tenho essa conta" quando o mesmo boleto chega de novo por outro
              caminho (ex: nota por e-mail + PDF do boleto depois — ver
              gravarBoletoPdf.ts). Editar aqui pra um valor diferente do
              documento pode fazer o sistema não reconhecer o boleto repetido e
              criar uma conta gêmea — achado do Apolo, 18/08/2026 (risco raro,
              não observado ainda, mas é dinheiro dobrado se acontecer). */}
          {editDialog?.nota_fiscal_id && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              Esta conta veio de uma nota fiscal. Trocar valor, vencimento ou fornecedor
              pode fazer o sistema não reconhecer se o mesmo boleto chegar de novo por
              outro caminho (ex: PDF por e-mail) — e criar uma conta duplicada.
            </p>
          )}
          <div className="space-y-1.5">
            <Label>Descrição</Label>
            <Input
              value={editForm.descricao}
              onChange={e => setEditForm(f => ({ ...f, descricao: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Fornecedor</Label>
              <Input
                placeholder="Opcional"
                value={editForm.fornecedor}
                onChange={e => setEditForm(f => ({ ...f, fornecedor: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Categoria</Label>
              <Combobox
                placeholder="Opcional"
                value={editForm.categoria}
                onValueChange={categoria => setEditForm(f => ({ ...f, categoria }))}
                items={categoriasExistentes}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Vencimento</Label>
              <Input
                type="date"
                value={editForm.vencimento}
                onChange={e => setEditForm(f => ({ ...f, vencimento: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Valor (R$)</Label>
              <Input
                type="number" min="0" step="0.01" placeholder="0,00"
                value={editForm.valor}
                onChange={e => setEditForm(f => ({ ...f, valor: e.target.value }))}
              />
            </div>
          </div>
          {/* Conta já paga: o gasto correspondente pode estar em 2 lugares
              diferentes, dependendo de como a conta nasceu — achado do Apolo,
              18/08/2026, corrigindo o texto genérico de antes. Conta de NOTA
              (nota_fiscal_id preenchido) NUNCA cria lançamento próprio — o
              gasto já mora nos itens da NF-e (ver precisaCriarLancamento em
              api/src/services/contas/pagamento.ts); o aviso antigo mandava o
              dono procurar no Financeiro uma linha "Conta paga" que não existe
              nesse caso. Só avisa sobre o Financeiro quando `lancamento_id`
              confirma que existe, de verdade, um lançamento pra corrigir lá. */}
          {editDialog?.status === 'paga' && editDialog.lancamento_id && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              Esta conta já está paga — o gasto que ela lançou no Financeiro não muda
              sozinho. Corrija por lá também, na linha deste lançamento.
            </p>
          )}
          {editDialog?.status === 'paga' && !editDialog.lancamento_id && editDialog.nota_fiscal_id && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              Esta conta veio de uma nota fiscal — o gasto de verdade está nos itens
              dessa nota, não num lançamento próprio aqui. Corrija o centro de custo do
              item lá no Financeiro (não vai achar uma linha "Conta paga" pra esta conta).
            </p>
          )}
          {editErro && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{editErro}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditDialog(null)}>Cancelar</Button>
            <Button onClick={handleEditarConta} disabled={salvando || !editForm.descricao.trim()}>
              {salvando ? 'Salvando…' : 'Salvar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: marcar como paga ── */}
      <Dialog open={!!pagarDialog} onOpenChange={open => { if (!open) { setPagarDialog(null); setPagarErro(null) } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Marcar como paga</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{pagarDialog?.descricao}</span>
            {pagarDialog?.fornecedor && <> — {pagarDialog.fornecedor}</>}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Data do pagamento</Label>
              <Input
                type="date"
                value={pagarForm.data_pagamento}
                onChange={e => setPagarForm(f => ({ ...f, data_pagamento: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Valor pago (R$)</Label>
              <Input
                type="number" min="0" step="0.01" placeholder="0,00"
                value={pagarForm.valor_pago}
                onChange={e => setPagarForm(f => ({ ...f, valor_pago: e.target.value }))}
              />
            </div>
          </div>
          {pagarErro && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{pagarErro}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPagarDialog(null)}>Cancelar</Button>
            <Button
              onClick={handleMarcarPaga}
              disabled={salvando || !pagarForm.valor_pago || !pagarForm.data_pagamento}
            >
              {salvando ? 'Salvando…' : 'Confirmar pagamento'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: desfazer pagamento ── */}
      <Dialog open={!!desfazerDialog} onOpenChange={open => { if (!open) { setDesfazerDialog(null); setDesfazerErro(null) } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Desfazer o pagamento?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{desfazerDialog?.descricao}</span>
            {desfazerDialog?.fornecedor && <> ({desfazerDialog.fornecedor})</>} volta a ficar
            aberta, e a data e o valor pagos são apagados.
          </p>
          <p className="text-sm text-muted-foreground">
            O gasto que este pagamento lançou no Financeiro também será removido.
            Use quando o valor ou a data foram digitados errado — depois é só marcar
            como paga de novo, com os dados certos.
          </p>
          {desfazerErro && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{desfazerErro}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDesfazerDialog(null)}>Cancelar</Button>
            <Button variant="destructive" onClick={handleDesfazerPagamento} disabled={salvando}>
              {salvando ? 'Desfazendo…' : 'Desfazer pagamento'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: dispensar ── */}
      <Dialog open={!!dispensarDialog} onOpenChange={open => { if (!open) { setDispensarDialog(null); setDispensarErro(null) } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Dispensar esta conta?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{dispensarDialog?.descricao}</span>
            {dispensarDialog?.fornecedor && <> ({dispensarDialog.fornecedor})</>} deixa de aparecer como
            pendente este mês. Use quando, excepcionalmente, não houver cobrança.
          </p>
          {dispensarErro && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{dispensarErro}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDispensarDialog(null)}>Cancelar</Button>
            <Button variant="destructive" onClick={handleDispensar} disabled={salvando}>
              {salvando ? 'Dispensando…' : 'Dispensar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: informar data de vencimento ── */}
      <DialogoVencimento
        conta={dataDialog}
        onFechar={() => setDataDialog(null)}
        onSalvo={() => { setDataDialog(null); load() }}
      />

      {/* ── Formulários: nova conta fixa / avulsa ── */}
      <FormularioContaFixa
        open={novaFixaOpen}
        onOpenChange={setNovaFixaOpen}
        onSalvo={load}
        categoriasExistentes={categoriasExistentes}
      />
      <FormularioContaAvulsa
        open={novaAvulsaOpen}
        onOpenChange={setNovaAvulsaOpen}
        onSalvo={() => { setFiltroMes('todos'); load() }}
        categoriasExistentes={categoriasExistentes}
      />
    </div>
  )
}

function PageSkeleton() {
  return (
    <div className="p-6 space-y-6 animate-pulse">
      <div className="h-8 w-48 bg-muted rounded" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-28 bg-muted rounded-xl" />)}
      </div>
      <div className="h-72 bg-muted rounded-xl" />
    </div>
  )
}
