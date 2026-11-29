import { Text, t } from "@davimurta/stilus-next";
import type { Metadata } from "next";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await t("about.meta.title", "Sobre", { maxLength: 160 }),
    description: await t(
      "about.meta.description",
      "Conheça a história e a equipe da Oficina Exemplo.",
      { maxLength: 160 },
    ),
  };
}

export default function AboutPage() {
  return (
    <article>
      <Text as="h1" k="about.title" maxLength={160}>
        Sobre a Oficina Exemplo
      </Text>
      <Text as="p" className="lead" multiline k="about.lead" maxLength={1000}>
        Uma empresa familiar que cresceu consertando o que outros descartam.
      </Text>

      <Text as="h2" k="about.history.title" maxLength={160}>
        Nossa história
      </Text>
      <Text as="p" multiline k="about.history.body" maxLength={1000}>
        Começamos em uma garagem, em 2004, com uma bancada e muita vontade de resolver problemas.
        Hoje atendemos centenas de clientes por mês, sem perder o cuidado do primeiro dia.
      </Text>

      <Text as="h2" k="about.process.title" maxLength={160}>
        Como trabalhamos
      </Text>
      <Text as="p" multiline k="about.process.body" maxLength={1000}>
        Explicamos o problema antes de mexer em qualquer coisa. Se não vale a pena consertar, a
        gente fala.
      </Text>
    </article>
  );
}
