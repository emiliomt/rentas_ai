import { z } from "zod";
import "./comunes"; // locale es de zod

export const passwordSchema = z
  .object({
    password: z.string().min(10, "Mínimo 10 caracteres").max(72, "Máximo 72 caracteres"),
    confirmar: z.string(),
  })
  .refine((d) => d.password === d.confirmar, { path: ["confirmar"], message: "Las contraseñas no coinciden" });
