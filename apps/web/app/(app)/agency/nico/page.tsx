import { MesaNico } from '@/components/nico/MesaNico';

/** NICO no modo agência (ADR-0060): clientes, Daily, equipe, onboarding e aprovações. */
export default function NicoAgenciaPage() {
  return <MesaNico escopo="agencia" />;
}
