/**
 * Al abrir la app en un equipo recién estrenado (sin ningún proyecto) y con proyectos esperando en la cuenta, se ofrece clonarlos.
 * Hay que esperar a que llegue la lista de proyectos de este equipo: antes de eso está vacía y, si los pendientes llegaban primero, el
 * modal se abría en cada arranque aunque el equipo tuviera proyectos.
 */
export function ofrecerClonarPendientes(e: { pendientes: number; proyectos: number; proyectosCargados: boolean }): boolean {
  return e.proyectosCargados && e.pendientes > 0 && e.proyectos === 0
}

const CLAVE_VER_SIN_ENLAZAR = 'odesk.sidebar.ver-sin-enlazar'

/** ¿Enseñar en la barra lateral lo que no tiene carpeta en este equipo? Apagado por defecto; se elige en «Configurar proyectos», por equipo. */
export function leerVerSinEnlazar(): boolean {
  try {
    return localStorage.getItem(CLAVE_VER_SIN_ENLAZAR) === '1'
  } catch {
    return false
  }
}
export function guardarVerSinEnlazar(ver: boolean): void {
  try {
    if (ver) localStorage.setItem(CLAVE_VER_SIN_ENLAZAR, '1')
    else localStorage.removeItem(CLAVE_VER_SIN_ENLAZAR)
  } catch {
    // sin almacenamiento: dura solo esta sesión
  }
}

/** Un grupo sin ningún proyecto enlazado aquí no se lista en la barra lateral, salvo que su pestaña esté abierta o se haya pedido verlos. */
export const grupoEnBarra = (e: { proyectos: number; abierto: boolean; verSinEnlazar: boolean }): boolean => e.proyectos > 0 || e.abierto || e.verSinEnlazar
