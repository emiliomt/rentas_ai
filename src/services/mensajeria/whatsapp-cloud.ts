import type { MensajeSaliente, MessagingProvider, ResultadoEnvio } from "./proveedor";

/**
 * Esqueleto de WhatsApp Cloud API. NO está implementado: falta la cuenta de WhatsApp Business, el número verificado
 * y las plantillas aprobadas por Meta (fuera de la ventana de 24 h solo se pueden mandar plantillas aprobadas).
 * Mientras tanto, enviar con este proveedor deja el mensaje en «fallido» con un motivo claro; nada sale.
 */
export class WhatsAppCloudProvider implements MessagingProvider {
  readonly nombre = "whatsapp_cloud";
  readonly entregaReal = true;

  async enviar(_m: MensajeSaliente): Promise<ResultadoEnvio> {
    return { ok: false, error: "WhatsApp Cloud API aún no está configurada en la app (proveedor sin implementar). Usa «Abrir en WhatsApp»." };
  }
}
