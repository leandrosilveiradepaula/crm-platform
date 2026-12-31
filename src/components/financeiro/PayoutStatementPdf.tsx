import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { PAYOUT_COVERAGE_LABELS, PAYOUT_PLACE_LABELS, periodLabel } from '@/config/professional-payouts';
import { formatPrice } from '@/config/scheduling';
import { statementDay } from '@/lib/finance/payout-statement';
import type { PayoutStatement } from '@/services/ProfessionalPayoutService';

const styles = StyleSheet.create({
    page: { padding: 40, fontSize: 9, fontFamily: 'Helvetica' },
    title: { fontSize: 15, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
    heading: { fontSize: 11, fontFamily: 'Helvetica-Bold', marginTop: 16, marginBottom: 6 },
    row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: 'lightgray', paddingVertical: 4 },
    head: { fontFamily: 'Helvetica-Bold' },
    date: { width: '14%' },
    service: { width: '32%', paddingRight: 6 },
    place: { width: '16%' },
    money: { width: '12%', textAlign: 'right' },
    percent: { width: '14%', textAlign: 'right' },
    total: { marginTop: 6, textAlign: 'right', fontFamily: 'Helvetica-Bold', fontSize: 11 },
    note: { marginTop: 18, color: 'dimgray' },
});

const money = (cents: number) => formatPrice(cents / 100);

/** The statement of one payout. A line is a session with its date, service, place and money; it never names the patient. */
export function PayoutStatementPdf({ statement }: { statement: PayoutStatement }) {
    const { payout, lines, timeZone, clinicName } = statement;
    const cells = (key: string, values: [string, string, string, string, string, string], bold = false) => (
        <View key={key} style={bold ? [styles.row, styles.head] : styles.row} wrap={false}>
            <Text style={styles.date}>{values[0]}</Text>
            <Text style={styles.service}>{values[1]}</Text>
            <Text style={styles.place}>{values[2]}</Text>
            <Text style={styles.money}>{values[3]}</Text>
            <Text style={styles.percent}>{values[4]}</Text>
            <Text style={styles.money}>{values[5]}</Text>
        </View>
    );
    return (
        <Document title="Demonstrativo do repasse" author={clinicName}>
            <Page size="A4" style={styles.page}>
                <Text style={styles.title}>{clinicName}</Text>
                <Text>Demonstrativo do repasse de {periodLabel(payout.periodStart)} ({PAYOUT_COVERAGE_LABELS[payout.coverage].toLowerCase()})</Text>
                <Text>Profissional: {payout.professionalName}</Text>

                <Text style={styles.heading}>Sessões atendidas</Text>
                {!lines.length ? <Text>Este repasse foi fechado antes do demonstrativo existir e não tem as sessões registradas.</Text> : <View>
                    {cells('head', ['Data', 'Serviço', 'Local', 'Sessão', 'Percentual', 'Repasse'], true)}
                    {lines.map((line, index) => cells(String(index), [
                        statementDay(line.startsAt, timeZone), line.serviceName || '-', PAYOUT_PLACE_LABELS[line.place],
                        line.baseCents === null ? 'sem valor' : money(line.baseCents), line.percent === null ? '-' : `${String(line.percent).replace('.', ',')}%`,
                        line.amountCents === null ? 'sem valor' : money(line.amountCents),
                    ]))}
                </View>}

                <Text style={styles.total}>Sessões: {payout.sessions}{payout.unpriced > 0 ? ` (${payout.unpriced} sem valor registrado, fora do total)` : ''}</Text>
                <Text style={styles.total}>Base: {money(payout.baseCents)}</Text>
                {payout.deductionCents > 0 && <Text style={styles.total}>Desconto de sessões recusadas pelo plano: {money(payout.deductionCents)}</Text>}
                <Text style={styles.total}>Valor do repasse: {money(payout.amountCents)}</Text>

                <Text style={styles.note}>O valor de cada sessão é o combinado com o paciente (particular) ou o valor do plano para a clínica (convênio), e cada repasse é arredondado para baixo, sessão a sessão. Este documento não é nota fiscal.</Text>
            </Page>
        </Document>
    );
}
