-- Aftrekbaar per post is weer weg: zakelijke kosten krijgen een eigen categorie.
alter table post drop column deductible;
delete from setting where name = 'savings:deductibleShare';
