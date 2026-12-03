import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AnexoBolha } from './AnexoBolha';

afterEach(cleanup);
const arquivo = { nome: 'Recebido', tamanho: 1200, url: '/api/inbox-arquivo/conversa/mensagem' };

it('abre a imagem original e apresenta o controle de voz na conversa', () => {
  const { rerender } = render(<AnexoBolha claro={false} anexo={{ ...arquivo, tipo: 'imagem', mime: 'image/jpeg' }} />);
  expect(screen.getByRole('img').getAttribute('src')).toEqual(arquivo.url);
  rerender(<AnexoBolha claro={false} anexo={{ ...arquivo, tipo: 'audio', mime: 'audio/ogg' }} />);
  expect(screen.getByRole('button', { name: 'Tocar áudio' })).toBeTruthy();
});

it('mostra vídeo com controles, reprodução inline e acesso ao original', () => {
  render(<AnexoBolha claro={false} anexo={{ ...arquivo, tipo: 'documento', video: true, mime: 'video/mp4' }} />);
  const video = screen.getByLabelText('Recebido') as HTMLVideoElement;
  expect(video.getAttribute('src')).toEqual(arquivo.url);
  expect(video.controls && video.playsInline).toBe(true);
  expect(screen.getByRole('link').getAttribute('href')).toEqual(arquivo.url);
});
