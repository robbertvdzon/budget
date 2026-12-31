-- Het deel van een bijschrijving dat een gift is (bijvoorbeeld van ouders). Dat deel telt niet als
-- eigen inkomen; de rest van het bedrag hoort bij de post van de betaling.
alter table txn add column gift numeric(14, 2) not null default 0;
