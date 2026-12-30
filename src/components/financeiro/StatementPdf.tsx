import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { formatPrice } from '@/config/scheduling';
import { calendarDate } from '@/lib/finance/statement';
import { LEDGER_METHOD_LABEL } from '@/services/PaymentLedgerService';
import type { PatientStatement } from '@/services/PatientReceivableService';

const styles = StyleSheet.create({
    page: { padding: 40, fontSize: 9, fontFamily: 'Helvetica' },
    title: { fontSize: 15, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
    heading: { fontSize: 11, fontFamily: 'Helvetica-Bold', marginTop: 16, marginBottom: 6 },
    row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: 'lightgray', paddingVertical: 4 },
    head: { fontFamily: 'Helvetica-Bold' },
    date: { width: '16%' },
    what: { width: '44%', paddingRight: 6 },
    when: { width: '24%' },
    value: { width: '16%', textAlign: 'right' },
    total: { marginTop: 6, textAlign: 'right', fontFamily: 'Helvetica-Bold', fontSize: 11 },
    pix: { flexDirection: 'row', marginTop: 8 },
    qr: { width: 96, height: 96, marginRight: 10 },
    code: { flex: 1, fontSize: 8 },
    note: { marginTop: 18, color: 'dimgray' },
});

const money = (cents: number) => formatPrice(cents / 100);
/** Lets a long code wrap anywhere without the hyphen the renderer would add, which would corrupt what is copied. */
const breakAnywhere = (word: string | null) => Array.from(word ?? '').flatMap((char) => [char, '']);

/** The statement handed to the patient or the guardian. */
export function StatementPdf({ statement }: { statement: PatientStatement }) {
    const { balance, today } = statement;
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: statement.timeZone, day: '2-digit', month: '2-digit', year: 'numeric' });
    const line = (key: string, cells: [string, string, string, string], head = false) => (
        <View key={key} style={head ? [styles.row, styles.head] : styles.row} wrap={false}>
            <Text style={styles.date}>{cells[0]}</Text>
            <Text style={styles.what}>{cells[1]}</Text>
            <Text style={styles.when}>{cells[2]}</Text>
            <Text style={styles.value}>{cells[3]}</Text>
        </View>
    );
    return (
        <Document title="Extrato do paciente" author={statement.clinicName}>
            <Page size="A4" style={styles.page}>
                <Text style={styles.title}>{statement.clinicName}</Text>
                <Text>Extrato de {statement.patientName} em {calendarDate(today)}</Text>
                {statement.guardianName && <Text>Responsável financeiro: {statement.guardianName}</Text>}
                {statement.planName && <Text>Plano de pagamento: {statement.planName}</Text>}

                <Text style={styles.heading}>Em aberto</Text>
                {!balance.sessions.length ? <Text>Nenhuma consulta em aberto.</Text> : <View>
                    {line('head', ['Consulta', 'Serviço e profissional', 'Vencimento', 'Valor'], true)}
                    {balance.sessions.map((session) => line(session.appointmentId, [
                        date.format(new Date(session.startsAt)),
                        `${session.serviceName}, ${session.professionalName}${session.outcome && session.outcome !== 'Presença' ? ` (${session.outcome.toLowerCase()})` : ''}`,
                        `${session.dueOn < today ? 'Venceu' : 'Vence'} em ${calendarDate(session.dueOn)}`,
                        money(session.amountCents),
                    ]))}
                </View>}
                {balance.abatedCents > 0 && <Text style={styles.total}>Já pago ou abatido: {money(balance.abatedCents)}</Text>}
                <Text style={styles.total}>Total em aberto: {money(balance.totalCents)}</Text>

                {balance.charges.filter((charge) => charge.payload).map((charge) => (
                    <View key={charge.id} style={styles.pix} wrap={false}>
                        {/* A PDF image has no alt text; the copy-and-paste code beside it says the same. */}
                        {/* eslint-disable-next-line jsx-a11y/alt-text */}
                        {charge.qrCodeDataUrl && <Image style={styles.qr} src={charge.qrCodeDataUrl} />}
                        <View style={styles.code}>
                            <Text style={styles.head}>Pix de {money(charge.balanceCents)}, vencimento em {calendarDate(charge.dueOn)}. Leia o QR no aplicativo do banco ou use o código:</Text>
                            <Text hyphenationCallback={breakAnywhere}>{charge.payload}</Text>
                        </View>
                    </View>
                ))}

                <Text style={styles.heading}>Pagamentos e devoluções dos últimos {statement.months} meses</Text>
                {!statement.paid.length ? <Text>Nenhum pagamento no período.</Text> : <View>
                    {line('head', ['Consulta', 'Serviço e profissional', 'Baixa', 'Valor'], true)}
                    {statement.paid.map((row) => line(`${row.kind}-${row.appointmentId}-${row.occurredAt}`, [
                        date.format(new Date(row.startsAt)),
                        `${row.serviceName}, ${row.professionalName}`,
                        `${row.kind === 'refund' ? 'Devolvido' : LEDGER_METHOD_LABEL[row.method]} em ${date.format(new Date(row.occurredAt))}`,
                        row.amountCents === null ? '-' : money(row.amountCents),
                    ]))}
                </View>}

                <Text style={styles.note}>A baixa de um pagamento aparece depois da conferência no extrato bancário. Este documento não é recibo nem nota fiscal.</Text>
            </Page>
        </Document>
    );
}
