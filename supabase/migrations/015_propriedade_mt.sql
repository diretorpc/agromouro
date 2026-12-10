-- ============================================================
-- AgroMouro — acrescenta 'MT' às propriedades de contas_a_pagar
-- Executar no Supabase SQL Editor: colar o arquivo INTEIRO e clicar em Run.
--
-- O QUE ESTE ARQUIVO TOCA: só troca a trava (CHECK) da coluna `propriedade`
-- criada na migration 014, de ('MG','TJ') para ('MG','TJ','MT'). Nenhuma
-- linha é alterada. ALARGAR a lista nunca falha por causa de dado existente.
-- É seguro colar quantas vezes for preciso.
-- ============================================================

ALTER TABLE contas_a_pagar
  DROP CONSTRAINT IF EXISTS contas_a_pagar_propriedade_check;

ALTER TABLE contas_a_pagar
  ADD CONSTRAINT contas_a_pagar_propriedade_check
  CHECK (propriedade IN ('MG', 'TJ', 'MT'));

-- Conferência: precisa devolver 1 linha, com 'MT' dentro da definição.
SELECT conname, pg_get_constraintdef(oid) AS regra
FROM pg_constraint
WHERE conname = 'contas_a_pagar_propriedade_check';
