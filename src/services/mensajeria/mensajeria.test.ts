import { describe, expect, it } from "vitest";
import { DryRunMessagingProvider } from "./dry-run";
import { enviarAprobados, type RpcCliente } from "./enviar";
import type { MessagingProvider } from "./proveedor";
import { WhatsAppCloudProvider } from "./whatsapp-cloud";

const MSG = { id: "m1", canal: "whatsapp", destinatario: "528112345678", plantilla: "libre", variables: {}, cuerpo: "Hola" };
function clienteFalso(reservables: Set<string>) {
  const llamadas: { fn: string; args: Record<string, unknown> | undefined }[] = [];
  const cliente: RpcCliente = {
    rpc: async (fn, args) => {
      llamadas.push({ fn, args });
      if (fn === "begin_message_send") return { data: reservables.delete(String(args?.p_id)) ? { ...MSG, id: args?.p_id } : null, error: null };
      return { data: null, error: null };
    },
  };
  return { cliente, llamadas };
}

describe("enviarAprobados", () => {
  it("dry-run: reserva, 'envía' y marca enviado", async () => {
    const { cliente, llamadas } = clienteFalso(new Set(["a"]));
    const p = new DryRunMessagingProvider();
    const r = await enviarAprobados(cliente, p, ["a"]);
    expect(r).toMatchObject({ enviados: 1, fallidos: 0, omitidos: 0, enviadosIds: ["a"] });
    expect(p.enviados).toHaveLength(1);
    expect(llamadas.map((l) => l.fn)).toEqual(["begin_message_send", "mark_message_sent"]);
    expect(llamadas[1]!.args).toMatchObject({ p_proveedor: "dry-run" });
  });
  it("no reservado (no aprobado o ya en envío): se omite y no se llama al proveedor", async () => {
    const { cliente } = clienteFalso(new Set());
    const p = new DryRunMessagingProvider();
    expect(await enviarAprobados(cliente, p, ["x"])).toMatchObject({ enviados: 0, omitidos: 1 });
    expect(p.enviados).toHaveLength(0);
  });
  it("el mismo id dos veces solo se envía una vez", async () => {
    const { cliente } = clienteFalso(new Set(["a"]));
    const r = await enviarAprobados(cliente, new DryRunMessagingProvider(), ["a", "a"]);
    expect(r).toMatchObject({ enviados: 1, omitidos: 1 });
  });
  it("proveedor con error o que lanza: queda fallido con el motivo", async () => {
    for (const p of [new WhatsAppCloudProvider(), { nombre: "x", entregaReal: true, enviar: async () => { throw new Error("boom"); } } as MessagingProvider]) {
      const { cliente, llamadas } = clienteFalso(new Set(["a"]));
      const r = await enviarAprobados(cliente, p, ["a"]);
      expect(r).toMatchObject({ enviados: 0, fallidos: 1 });
      expect(llamadas.at(-1)!.fn).toBe("mark_message_failed");
      expect(String(llamadas.at(-1)!.args?.p_error).length).toBeGreaterThan(3);
    }
  });
});
