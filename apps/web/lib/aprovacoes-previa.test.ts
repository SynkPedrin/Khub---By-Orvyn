import { describe, expect, it } from 'vitest';
import { descreverLink } from './aprovacoes';

describe('descreverLink', () => {
  it('reconhece os sites mais usados para mandar material', () => {
    expect(descreverLink('https://www.canva.com/design/DAF123/view')?.site).toBe('Canva');
    expect(descreverLink('https://drive.google.com/file/d/abc/view')?.site).toBe('Google Drive');
    expect(descreverLink('https://docs.google.com/spreadsheets/d/abc')?.site).toBe('Google Drive');
    expect(descreverLink('https://www.figma.com/file/x')?.site).toBe('Figma');
  });
  it('tira o id do YouTube (watch, youtu.be e shorts) para a miniatura', () => {
    expect(descreverLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.youtubeId).toBe('dQw4w9WgXcQ');
    expect(descreverLink('https://youtu.be/dQw4w9WgXcQ')?.youtubeId).toBe('dQw4w9WgXcQ');
    expect(descreverLink('https://youtube.com/shorts/abcDEF12345')?.youtubeId).toBe('abcDEF12345');
  });
  it('site desconhecido mostra o domínio; link inválido ou vazio = null', () => {
    expect(descreverLink('https://meusite.com.br/x')?.site).toBe('meusite.com.br');
    expect(descreverLink('não é link')).toBeNull();
    expect(descreverLink(null)).toBeNull();
  });
});
