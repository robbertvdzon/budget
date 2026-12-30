-- Een terugkerende post zonder vaste maanden: zoveel keer per jaar, op wisselende momenten (de kapper, 10 keer).
-- 0 = vaste maanden volgens every_months, zoals tot nu toe.
alter table post add column times_per_year integer not null default 0;
