-- ============================================================
-- AgroMouro — coluna "propriedade" (MG ou TJ) em contas_a_pagar
-- Executar no Supabase SQL Editor: colar o arquivo INTEIRO e clicar em Run.
--
-- O QUE ESTE ARQUIVO TOCA: só CRIA uma coluna nova, nula. Não altera nem
-- apaga nenhuma linha existente. É seguro colar quantas vezes for preciso.
--
-- POR QUE EXISTE: a tela de Contas mostra só a fazenda ativa, mas dentro dela
-- há conta que pertence à MG e conta que pertence a Tejuco (TJ). Quem preenche
-- é o dono, na própria tabela, e o valor vai para a coluna CC do Excel
-- (livro caixa), onde o contador filtra por 'MG' / 'TJ'.
--
-- POR QUE NULA: as contas que já existem não têm essa informação, e chutar
-- 'MG' em todas esconderia as que são de Tejuco. Nula = "ainda não marcada".
--
-- NOME: `propriedade`, e não `centro_custo`, porque "centro de custo" já
-- significa outra coisa neste projeto (categoria do gasto: defensivo,
-- fertilizante... — ver api/src/database/migrations/002).
-- ============================================================

ALTER TABLE contas_a_pagar
  ADD COLUMN IF NOT EXISTS propriedade TEXT;

-- CHECK separado do ADD COLUMN: se a coluna já existir de uma execução
-- anterior, o ADD COLUMN vira no-op e o CHECK precisa ser garantido mesmo
-- assim. NULL passa em CHECK por definição no Postgres — é o que queremos.
ALTER TABLE contas_a_pagar
  DROP CONSTRAINT IF EXISTS contas_a_pagar_propriedade_check;

ALTER TABLE contas_a_pagar
  ADD CONSTRAINT contas_a_pagar_propriedade_check
  CHECK (propriedade IN ('MG', 'TJ'));

-- Conferência: precisa devolver 1 linha.
SELECT column_name FROM information_schema.columns
WHERE table_name = 'contas_a_pagar' AND column_name = 'propriedade';
