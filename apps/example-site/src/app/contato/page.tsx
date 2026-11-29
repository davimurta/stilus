import { Text, editableText, t } from "@davimurta/stilus-next";
import type { Metadata } from "next";
import { FaqItem } from "@/components/faq-item";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await t("contact.meta.title", "Contato", { maxLength: 160 }),
    description: await t(
      "contact.meta.description",
      "Fale com a Oficina Exemplo por telefone, e-mail ou formulário.",
      { maxLength: 160 },
    ),
  };
}

export default async function ContactPage() {
  const [namePlaceholder, messagePlaceholder, faqQuestion, faqAnswer] = await Promise.all([
    t("contact.form.name-placeholder", "Seu nome", { maxLength: 160 }),
    t("contact.form.message-placeholder", "Conte o que precisa", { maxLength: 160 }),
    editableText("contact.faq.question", "Vocês atendem aos sábados?", { maxLength: 160 }),
    editableText("contact.faq.answer", "Sim, das 8h às 12h, com hora marcada.", {
      multiline: true,
      maxLength: 1000,
    }),
  ]);

  return (
    <>
      <Text as="h1" k="contact.title" maxLength={160}>
        Fale com a gente
      </Text>
      <Text as="p" className="lead" k="contact.lead" maxLength={160}>
        Respondemos em até um dia útil.
      </Text>

      <address>
        <Text as="p" k="contact.phone" maxLength={160}>
          Telefone: (31) 0000-0000
        </Text>
        <Text as="p" k="contact.hours" maxLength={160}>
          Horário: segunda a sexta, das 8h às 18h
        </Text>
      </address>

      <form className="contact-form" action="#" aria-label="Formulário de contato">
        <label>
          <Text k="contact.form.name-label" maxLength={160}>
            Nome
          </Text>
          <input name="name" type="text" placeholder={namePlaceholder} />
        </label>
        <label>
          <Text k="contact.form.message-label" maxLength={160}>
            Mensagem
          </Text>
          <textarea name="message" rows={4} placeholder={messagePlaceholder} />
        </label>
        <Text as="button" type="submit" className="button" k="contact.form.submit" maxLength={160}>
          Enviar mensagem
        </Text>
      </form>

      <FaqItem question={faqQuestion} answer={faqAnswer} />
    </>
  );
}
