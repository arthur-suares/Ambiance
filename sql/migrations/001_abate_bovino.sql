CREATE SCHEMA IF NOT EXISTS agro;

CREATE TABLE IF NOT EXISTS agro.fato_ibge_abate_bovino_uf_trimestre (
    uf_ibge text NOT NULL CHECK (uf_ibge ~ '^[0-9]{2}$'),
    uf text NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
    uf_nome text NOT NULL,
    ano integer NOT NULL CHECK (ano BETWEEN 1900 AND 2100),
    trimestre smallint NOT NULL CHECK (trimestre BETWEEN 1 AND 4),
    carcacas_kg bigint CHECK (carcacas_kg >= 0),
    animais_abatidos bigint CHECK (animais_abatidos >= 0),
    PRIMARY KEY (uf_ibge, ano, trimestre)
);

GRANT USAGE ON SCHEMA agro TO agro_ro;
GRANT SELECT ON agro.fato_ibge_abate_bovino_uf_trimestre TO agro_ro;
