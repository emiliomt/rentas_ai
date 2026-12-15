import { etiquetaDeLiquidacion } from "@/domain/comision";
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { capitalizar, formatFecha, formatPeriodo } from "@/lib/dates";
import type { EstadoCuenta } from "@/lib/liquidaciones";
import { formatMXN } from "@/lib/money";

const VERDE = "#1f6b4f";
const GRIS = "#57534e";
const LINEA = "#d6d3d1";

const s = StyleSheet.create({
  page: { paddingTop: 40, paddingBottom: 56, paddingHorizontal: 40, fontFamily: "Helvetica", fontSize: 9.5, color: "#1c1917" },
  marca: { fontSize: 18, fontFamily: "Helvetica-Bold", color: VERDE },
  titulo: { fontSize: 12, marginTop: 2, color: GRIS },
  borrador: { marginTop: 10, padding: 6, backgroundColor: "#fef3c7", color: "#78350f", fontFamily: "Helvetica-Bold", textAlign: "center" },
  caja: { marginTop: 14, flexDirection: "row", justifyContent: "space-between" },
  etiqueta: { color: GRIS, fontSize: 8, marginBottom: 1 },
  valor: { fontSize: 10.5 },
  h2: { marginTop: 18, marginBottom: 5, fontSize: 11, fontFamily: "Helvetica-Bold", color: VERDE },
  cab: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: LINEA, paddingBottom: 3, color: GRIS, fontSize: 8 },
  fila: { flexDirection: "row", paddingVertical: 3, borderBottomWidth: 0.5, borderBottomColor: "#e7e5e4" },
  cFecha: { width: "14%" },
  cConcepto: { width: "52%", paddingRight: 6 },
  cDetalle: { width: "20%", paddingRight: 6 },
  cMonto: { width: "14%", textAlign: "right" },
  vacio: { color: GRIS, fontStyle: "italic", paddingVertical: 4 },
  resumen: { marginTop: 20, alignSelf: "flex-end", width: "62%", borderWidth: 1, borderColor: LINEA, padding: 10 },
  rRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  rNeto: { flexDirection: "row", justifyContent: "space-between", marginTop: 5, paddingTop: 6, borderTopWidth: 1, borderTopColor: LINEA, fontFamily: "Helvetica-Bold", fontSize: 11.5 },
  nota: { marginTop: 6, fontSize: 8, color: GRIS },
  pie: { position: "absolute", bottom: 24, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: GRIS },
});

const metodo: Record<string, string> = { spei: "SPEI", efectivo: "Efectivo", deposito: "Depósito", otro: "Otro" };
const categoria: Record<string, string> = { mantenimiento: "Mantenimiento", predial: "Predial", agua: "Agua", luz: "Luz", legal: "Legal", otro: "Otro" };

export function EstadoCuentaPdf({ ec, generado }: { ec: EstadoCuenta; generado: string }) {
  const { liquidacion: l, propietario: p, pagos, gastos } = ec;
  const pagada = l.estado === "pagada";
  const neto = Number(l.neto);
  const periodo = capitalizar(formatPeriodo(l.periodo));

  return (
    <Document title={`Estado de cuenta ${periodo} - ${p.nombre}`} author="Anzu Rentas" subject="Estado de cuenta del propietario">
      <Page size="LETTER" style={s.page}>
        <Text style={s.marca}>Anzu Rentas</Text>
        <Text style={s.titulo}>Estado de cuenta · {periodo}</Text>
        {!pagada ? <Text style={s.borrador}>BORRADOR - no es un comprobante de pago{ec.desactualizada ? " (hay movimientos posteriores al cálculo)" : ""}</Text> : null}

        <View style={s.caja}>
          <View>
            <Text style={s.etiqueta}>Propietario</Text>
            <Text style={s.valor}>{p.nombre}</Text>
            {p.rfc ? <Text style={{ color: GRIS }}>RFC {p.rfc}</Text> : null}
          </View>
          <View style={{ textAlign: "right" }}>
            <Text style={s.etiqueta}>{pagada ? "Pagada el" : "Estado"}</Text>
            <Text style={s.valor}>{pagada ? formatFecha(l.fecha_pago!) : "Pendiente de pago"}</Text>
            {p.clabe && pagada && neto > 0 ? <Text style={{ color: GRIS }}>CLABE **** {p.clabe.slice(-4)}</Text> : null}
          </View>
        </View>

        <Text style={s.h2}>Rentas cobradas</Text>
        <View style={s.cab} fixed>
          <Text style={s.cFecha}>Fecha</Text><Text style={s.cConcepto}>Unidad y concepto</Text><Text style={s.cDetalle}>Método</Text><Text style={s.cMonto}>Monto</Text>
        </View>
        {pagos.length === 0 ? <Text style={s.vacio}>Sin cobros en este corte.</Text> : pagos.map((x) => (
          <View key={x.pago_id} style={s.fila} wrap={false}>
            <Text style={s.cFecha}>{formatFecha(x.fecha)}</Text>
            <Text style={s.cConcepto}>{x.propiedad} · {x.unidad} - renta de {formatPeriodo(x.periodo_cargo)}</Text>
            <Text style={s.cDetalle}>{metodo[x.metodo] ?? x.metodo}</Text>
            <Text style={s.cMonto}>{formatMXN(x.monto)}</Text>
          </View>
        ))}

        <Text style={s.h2}>Gastos atribuibles al propietario</Text>
        {gastos.length === 0 ? <Text style={s.vacio}>Sin gastos atribuibles en este corte.</Text> : gastos.map((x) => (
          <View key={x.gasto_id} style={s.fila} wrap={false}>
            <Text style={s.cFecha}>{formatFecha(x.fecha)}</Text>
            <Text style={s.cConcepto}>{x.concepto} ({x.propiedad} · {x.unidad}){x.proveedor ? ` - ${x.proveedor}` : ""}</Text>
            <Text style={s.cDetalle}>{categoria[x.categoria] ?? x.categoria}</Text>
            <Text style={s.cMonto}>{formatMXN(x.monto)}</Text>
          </View>
        ))}

        <View style={s.resumen} wrap={false}>
          <View style={s.rRow}><Text>Rentas cobradas</Text><Text>{formatMXN(l.rentas_cobradas)}</Text></View>
          <View style={s.rRow}><Text>Comisión de administración ({etiquetaDeLiquidacion(l)})</Text><Text>- {formatMXN(l.comision)}</Text></View>
          <View style={s.rRow}><Text>Gastos atribuibles</Text><Text>- {formatMXN(l.gastos)}</Text></View>
          {Number(l.saldo_anterior) !== 0 ? <View style={s.rRow}><Text>Saldo anterior</Text><Text>{formatMXN(l.saldo_anterior)}</Text></View> : null}
          <View style={s.rNeto}><Text>{neto < 0 ? "Saldo a cargo del propietario" : "Neto a pagar"}</Text><Text>{formatMXN(neto)}</Text></View>
          {neto < 0 ? <Text style={s.nota}>Este saldo se descuenta en la siguiente liquidación.</Text> : null}
        </View>

        <View style={s.pie} fixed>
          <Text>Anzu Rentas · Generado el {generado} (hora de Monterrey)</Text>
          <Text render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
