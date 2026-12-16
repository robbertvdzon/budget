-- Waar een categorie voor bedoeld is. Null = nog nooit ingevuld: de app zet er bij het starten
-- eenmalig de standaardtekst in. Een lege tekst is een bewuste keuze en blijft leeg.
alter table category add column description varchar(200);

-- Vaste lasten (F), wisselend (V) of leeg: de app leidt het af uit de posten in het budget.
alter table category add column nature varchar(1) not null default '';

-- Een regel kan voor één rekening gelden (de korte code van de rekening); leeg = alle rekeningen.
alter table rule add column account varchar(10) not null default '';
