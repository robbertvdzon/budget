-- Een post die zakelijk aftrekbaar is (bij Karen): de echte kosten zijn dan lager dan het bedrag.
alter table post add column deductible boolean not null default false;
