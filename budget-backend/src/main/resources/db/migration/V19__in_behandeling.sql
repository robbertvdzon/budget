-- Betalingen die de bank nog niet definitief heeft geboekt, en de dag waarop echt is betaald.
-- ABN AMRO boekt betalingen van een weekend of feestdag pas op de volgende werkdag.
alter table bank_raw add column paid_on date;
alter table bank_raw add column pending boolean not null default false;
alter table txn add column pending boolean not null default false;
