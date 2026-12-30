-- De budget-app praat sinds 31 dec 2026 zelf met de bank (Enable Banking); robberts-assistent haalt
-- zijn gegevens daarna hier op.

-- De toestemming per rekening: met [uid] haal je de boekingen op, tot [valid_until].
create table bank_link (
    account_id  varchar(80)  primary key,
    uid         varchar(64)  not null,
    iban        varchar(40)  not null default '',
    name        varchar(200) not null default '',
    session_id  varchar(80)  not null default '',
    valid_until timestamp    not null,
    -- De saldi zoals de bank ze bij het laatste ophalen gaf (JSON).
    balances    text
);

-- Elke boeking precies zoals de bank hem gaf (JSON), met de id die de app eraan geeft. Zo kan
-- robberts-assistent er zijn eigen administratie ongewijzigd uit blijven opbouwen.
create table bank_raw (
    id           varchar(80) primary key,
    account_id   varchar(80) not null,
    booking_date date        not null,
    -- Volgorde binnen één ophaalbeurt, zoals de bank ze gaf.
    seq          integer     not null default 0,
    payload      text        not null,
    fetched_at   timestamp   not null
);
create index bank_raw_account_date on bank_raw (account_id, booking_date);

-- Een lopende toestemmingsaanvraag: de bank komt terug met deze state.
create table bank_pending (
    state      varchar(100) primary key,
    expires_at timestamp    not null
);
