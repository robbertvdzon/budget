-- Naast ABN AMRO ook andere banken (Revolut, Trade Republic): bij elke toestemming hoort een bank.
-- De waarde is de naam in de enum Bank; alles wat er al was, is van ABN AMRO.
alter table bank_link add column bank varchar(40) not null default 'ABN_AMRO';
alter table bank_pending add column bank varchar(40) not null default 'ABN_AMRO';
