'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ehCelular, rotaMobileDe } from '@/lib/dispositivo';
import { MotionConfig } from 'framer-motion';
import { Sidebar } from '@/components/shell/Sidebar';
import { BottomNav } from '@/components/shell/BottomNav';
import { Topbar } from '@/components/shell/Topbar';
import { AmbientBackground } from '@/components/shell/AmbientBackground';
import { PageTransition } from '@/components/shell/PageTransition';
import { PersonalizationProvider } from '@/components/app/PersonalizationProvider';
import { CommandBar } from '@/components/app/CommandBar';
import { PortaoDeModulo } from '@/components/app/PortaoDeModulo';
import { Icon } from '@/components/icons';
import { ToastProvider, useFocusTrap, useScrollLock } from '@/components/kit';

/**
 * Shell do KHUB.
 *
 * Duas superfícies de Liquid Glass flutuando sobre o ambient (ADR-0029):
 * sidebar à esquerda e topbar no topo. O conteúdo rola por baixo delas.
 *
 * Layout: a sidebar é fixa e não rola; só o `<main>` rola. Isso mantém a
 * navegação sempre alcançável em telas densas (pipeline, inbox, canvas).
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  const [drawer, setDrawer] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  // Celular no NAVEGADOR caindo na versão de computador: redireciona para a
  // tela equivalente do app (/m), que é feita para o dedo. Sem equivalente,
  // fica na desktop (pipeline, marketing…).
  useEffect(() => {
    if (!ehCelular()) return;
    const destino = rotaMobileDe(pathname);
    if (destino && destino !== pathname) router.replace(destino);
  }, [pathname, router]);

  // Navegar fecha o drawer — inclusive quando a navegação parte de um link
  // dentro do conteúdo, não só da sidebar.
  useEffect(() => {
    setDrawer(false);
  }, [pathname]);

  // Drawer mobile é um diálogo: trava a rolagem do corpo, prende o foco,
  // fecha com Esc e devolve o foco ao botão do menu (Q1.8).
  const gaveta = useRef<HTMLDivElement>(null);
  useScrollLock(drawer);
  useFocusTrap(gaveta, drawer, { onEsc: () => setDrawer(false) });

  return (
    // "Reduzir movimento" do sistema desliga transform/layout do framer-motion
    // na área logada inteira (o CSS global já zera as animações de CSS).
    <MotionConfig reducedMotion="user">
    <ToastProvider>
    <PersonalizationProvider>
      <a href="#conteudo" className="skip-link">
        Pular para o conteúdo
      </a>

      <AmbientBackground />

      <div className="relative flex h-[100dvh] overflow-hidden">
        {/* Sidebar flutuante — desktop */}
        <aside className="hidden shrink-0 p-3 lg:block">
          <Sidebar />
        </aside>

        {/* Coluna de conteúdo */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="p-3 pb-0 max-lg:px-3">
            <Topbar />
          </div>

          {/* pb extra no mobile: o conteúdo rola por baixo da barra inferior
              flutuante (mesma ideia da topbar) sem ficar escondido atrás dela. */}
          <main id="conteudo" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto scrollbar-thin max-lg:pb-[calc(7rem+env(safe-area-inset-bottom))]">
            {/* v2: sem rodapé de slogan — a assinatura da marca vive nos
                momentos definidos (login, boas-vindas, NICO), não em toda página. */}
            <PageTransition><PortaoDeModulo>{children}</PortaoDeModulo></PageTransition>
          </main>
        </div>

        {/* Drawer de navegação — mobile e tablet */}
        {drawer && (
          <div
            ref={gaveta}
            className="fixed inset-0 z-drawer lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Menu de navegação"
          >
            <button
              type="button"
              className="lg-backdrop absolute inset-0"
              onClick={() => setDrawer(false)}
              aria-label="Fechar menu de navegação"
              // Só para o toque/clique fora; no teclado o X e o Esc fecham.
              tabIndex={-1}
            />
            <div className="absolute inset-y-0 left-0 animate-fade-in p-2">
              <Sidebar onNavigate={() => setDrawer(false)} />
            </div>
            <button
              type="button"
              className="btn btn-icon btn-sm absolute left-[calc(var(--sidebar-w)+20px)] top-4"
              onClick={() => setDrawer(false)}
              aria-label="Fechar menu"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        )}

        <CommandBar />
        {/* Navegação inferior — mobile/tablet; "Menu" abre a gaveta completa. */}
        <BottomNav onMenu={() => setDrawer(true)} />
        {/* v2: o balão flutuante da NICO sai; o acesso a ela fica na topbar
            ("Perguntar à NICO") e na rota /nyro — mesma funcionalidade. */}
      </div>
    </PersonalizationProvider>
    </ToastProvider>
    </MotionConfig>
  );
}
