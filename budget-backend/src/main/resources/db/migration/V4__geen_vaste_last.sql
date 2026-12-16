-- Wat de app als vaste last herkende maar het niet is: een toevallig ritme, zoals een bestelling
-- die elke maand terugkomt of twee betaalverzoeken met een jaar ertussen. De app laat het dan weg
-- bij de vaste lasten. Het kenmerk is hoe de app een reeks aanwijst: de tegenpartij, de categorie
-- en, als één tegenpartij daar meer reeksen heeft, de woorden waaraan je de reeks herkent.
-- Een leeg label geldt voor alles van die tegenpartij in die categorie.
create table not_fixed (
    merchant_key varchar(120) not null,
    category_id  bigint       not null,
    label        varchar(120) not null default '',
    primary key (merchant_key, category_id, label)
);
