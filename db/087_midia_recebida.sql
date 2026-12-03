-- A coluna binária usa o mesmo isolamento e ciclo de vida da mensagem.
-- A listagem lê apenas os metadados do anexo. O endpoint de arquivo lê os bytes.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS arquivo_recebido BYTEA;
