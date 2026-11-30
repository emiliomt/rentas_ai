/** CLABE interbancaria: 18 dígitos; el último es verificador (pesos 3-7-1 sobre los primeros 17). */
const PESOS = [3, 7, 1];

export function digitoVerificadorClabe(primeros17: string): number {
  let suma = 0;
  for (let i = 0; i < 17; i++) suma += (Number(primeros17[i]) * (PESOS[i % 3] as number)) % 10;
  return (10 - (suma % 10)) % 10;
}

export function clabeValida(clabe: string): boolean {
  return /^\d{18}$/.test(clabe) && digitoVerificadorClabe(clabe.slice(0, 17)) === Number(clabe[17]);
}
