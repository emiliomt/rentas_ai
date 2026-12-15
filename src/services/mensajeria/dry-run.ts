import type { MensajeSaliente, MessagingProvider, ResultadoEnvio } from "./proveedor";

/** No envía nada: deja una línea en el log (sin el texto ni el teléfono completo) y responde que «salió». */
export class DryRunMessagingProvider implements MessagingProvider {
  readonly nombre = "dry-run";
  readonly entregaReal = false;
  readonly enviados: MensajeSaliente[] = [];

  async enviar(m: MensajeSaliente): Promise<ResultadoEnvio> {
    this.enviados.push(m);
    console.log(JSON.stringify({ evento: "mensaje-dry-run", id: m.id, canal: m.canal, destinatario: `…${m.destinatario.slice(-4)}`, plantilla: m.plantilla, caracteres: m.cuerpo.length }));
    return { ok: true, proveedor: this.nombre, idProveedor: `dryrun-${m.id}` };
  }
}
