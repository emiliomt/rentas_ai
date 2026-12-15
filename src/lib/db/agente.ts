/**
 * Lista blanca de operaciones que n8n (rol `agent`) puede ejecutar. Hoy la impone Postgres con GRANT EXECUTE;
 * tras el corte a Mongo la impondrán los endpoints HTTP de la app (n8n nunca tendrá credenciales de base de datos).
 * Esta lista es la fuente única y una prueba la compara con los GRANT de las migraciones para que no se desvíe.
 */
export const OPERACIONES_AGENTE = ["create_incident", "generate_settlement", "list_overdue_charges", "normalizar_telefono_wa", "queue_message"] as const;
export type OperacionAgente = (typeof OPERACIONES_AGENTE)[number];

export const agentePuede = (operacion: string): operacion is OperacionAgente => (OPERACIONES_AGENTE as readonly string[]).includes(operacion);
