import { contextBridge, ipcRenderer } from 'electron'
import type { CambioControlPc, DatosControlPc } from '@shared/control-pc'

/**
 * Preload del `<webview>` de «Controlar otro PC»: lo único de Odesk que ve la app de control. Nada de `window.api`. main comprueba quién
 * llama (`control-pc-vista.ts`). Solo importa tipos: un preload con sandbox no puede cargar trozos compartidos (`chunks/…`), así que los
 * canales van escritos aquí (los mismos de `Canales`, lo comprueba `tests/control-pc.test.ts`).
 */
contextBridge.exposeInMainWorld('odeskEscritorio', {
  inicial: (): Promise<DatosControlPc> => ipcRenderer.invoke('control-pc:inicial') as Promise<DatosControlPc>,
  guardarVinculos: (valor: string | null): Promise<void> => ipcRenderer.invoke('control-pc:guardar-vinculos', valor) as Promise<void>,
  abrirVentana: (equipoId: string): Promise<void> => ipcRenderer.invoke('control-pc:abrir-ventana', equipoId) as Promise<void>,
  cerrarVentana: (): Promise<void> => ipcRenderer.invoke('control-pc:cerrar-ventana') as Promise<void>,
  alCambiar: (fn: (c: CambioControlPc) => void): (() => void) => {
    const oir = (_e: unknown, c: CambioControlPc): void => fn(c)
    ipcRenderer.on('control-pc:cambio', oir)
    return () => void ipcRenderer.removeListener('control-pc:cambio', oir)
  }
})
