-- ============================================================
-- AgroMouro — coluna "forma_pagamento" (PIX, BOLETO ou TED) em contas_a_pagar
-- Executar no Supabase SQL Editor: colar o arquivo INTEIRO e clicar em Run.
--
-- O QUE ESTE ARQUIVO TOCA: só CRIA uma coluna nova, nula. Não altera nem
-- apaga nenhuma linha existente. É seguro colar quantas vezes for preciso.
--
-- POR QUE EXISTE: o dono marca na própria tabela de Contas como a conta foi
-- paga, e o valor vai para a coluna DEPENDÊNCIA ORIGEM do Excel (livro caixa),
-- que o modelo do contador reserva para a forma de pagamento. Antes ela saía
-- vazia e era preenchida à mão, linha por linha.
--
-- POR QUE NULA: as contas que já existem não têm essa informação, e chutar
-- 'BOLETO' em todas esconderia as pagas por PIX ou TED. Nula = "ainda não marcada".
-- ============================================================

ALTER TABLE contas_a_pagar
  ADD COLUMN IF NOT EXISTS forma_pagamento TEXT;

-- CHECK separado do ADD COLUMN: se a coluna já existir de uma execução
-- anterior, o ADD COLUMN vira no-op e o CHECK precisa ser garantido mesmo
-- assim. NULL passa em CHECK por definição no Postgres — é o que queremos.
ALTER TABLE contas_a_pagar
  DROP CONSTRAINT IF EXISTS contas_a_pagar_forma_pagamento_check;

ALTER TABLE contas_a_pagar
  ADD CONSTRAINT contas_a_pagar_forma_pagamento_check
  CHECK (forma_pagamento IN ('PIX', 'BOLETO', 'TED'));

-- Conferência: precisa devolver 1 linha.
SELECT column_name FROM information_schema.columns
WHERE table_name = 'contas_a_pagar' AND column_name = 'forma_pagamento';
