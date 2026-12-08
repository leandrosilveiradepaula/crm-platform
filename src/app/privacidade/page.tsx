import type { Metadata } from 'next';
import { PLATFORM_PRODUCT } from '@/config/brand';

export const metadata: Metadata = {
    title: 'Política de privacidade',
    description: 'Como os dados de contatos e pacientes são tratados no atendimento.',
};

const SECTIONS: { id: string; title: string; paragraphs: string[] }[] = [
    {
        id: 'quem-somos',
        title: 'Quem trata os dados',
        paragraphs: [
            `Esta política vale para o atendimento feito pelo ${PLATFORM_PRODUCT.name}, usado pela clínica ou empresa com quem você conversa. Ela é a controladora dos seus dados, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018).`,
        ],
    },
    {
        id: 'dados',
        title: 'Quais dados usamos',
        paragraphs: [
            'Nome, telefone, mensagens de texto e áudio trocadas pelo WhatsApp ou pelo chat do site, informações de agendamento e as respostas que você der durante o atendimento.',
            'Informações de saúde só são registradas quando necessárias para o atendimento e ficam restritas à equipe autorizada.',
        ],
    },
    {
        id: 'uso',
        title: 'Para que usamos',
        paragraphs: [
            'Para responder às suas mensagens, marcar, lembrar e remarcar atendimentos, enviar avisos sobre o seu atendimento e melhorar o serviço.',
            'As mensagens podem ser respondidas primeiro por um assistente virtual, que passa a conversa para a equipe quando necessário. Não vendemos seus dados nem os usamos para publicidade de terceiros.',
        ],
    },
    {
        id: 'compartilhamento',
        title: 'Com quem compartilhamos',
        paragraphs: [
            'Somente com fornecedores necessários para o serviço funcionar, como o WhatsApp (Meta), a hospedagem, o banco de dados e o serviço de inteligência artificial que gera respostas e transcreve áudios. Eles tratam os dados apenas para essa finalidade.',
        ],
    },
    {
        id: 'guarda',
        title: 'Por quanto tempo guardamos',
        paragraphs: [
            'Pelo tempo necessário ao atendimento e ao cumprimento de obrigações legais, como a guarda de prontuários exigida para serviços de saúde.',
        ],
    },
    {
        id: 'exclusao',
        title: 'Seus direitos e exclusão de dados',
        paragraphs: [
            'Você pode pedir acesso, correção ou exclusão dos seus dados, ou deixar de receber mensagens, a qualquer momento. Basta pedir na mesma conversa do WhatsApp ou falar com a recepção.',
            'Atendemos o pedido em até 15 dias, mantendo apenas o que a lei obriga a guardar.',
        ],
    },
];

export default function PrivacyPolicyPage() {
    return (
        <main className="mx-auto max-w-2xl space-y-8 px-5 py-10 text-foreground">
            <header className="space-y-2">
                <h1 className="ds-type-page-title">Política de privacidade</h1>
                <p className="text-muted-foreground">Atualizada em 8 de dezembro de 2026.</p>
            </header>
            {SECTIONS.map((section) => (
                <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="space-y-2">
                    <h2 id={`${section.id}-title`} className="ds-type-section-title">{section.title}</h2>
                    {section.paragraphs.map((text) => <p key={text} className="ds-type-body leading-relaxed">{text}</p>)}
                </section>
            ))}
        </main>
    );
}
