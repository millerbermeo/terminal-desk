/**
 * Al abrir la app en un equipo recién estrenado (sin ningún proyecto) y con proyectos esperando en la cuenta, se ofrece clonarlos.
 * Hay que esperar a que llegue la lista de proyectos de este equipo: antes de eso está vacía y, si los pendientes llegaban primero, el
 * modal se abría en cada arranque aunque el equipo tuviera proyectos.
 */
export function ofrecerClonarPendientes(e: { pendientes: number; proyectos: number; proyectosCargados: boolean }): boolean {
  return e.proyectosCargados && e.pendientes > 0 && e.proyectos === 0
}
