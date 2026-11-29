import { Text, t } from "@davimurta/stilus-next";
import type { Metadata } from "next";
import Link from "next/link";

export async function generateMetadata(): Promise<Metadata> {
  return {
    // The layout's title.template only applies to child segments, not to this root page.
    title: { absolute: await t("home.meta.title", "Início | Oficina Exemplo", { maxLength: 160 }) },
    description: await t(
      "home.meta.description",
      "Consertos e manutenção com atendimento rápido e preço justo.",
      { maxLength: 160 },
    ),
  };
}

const features = [
  {
    slug: "same-day",
    title: "Atendimento no mesmo dia",
    body: "Chamados abertos até as 14h são atendidos no mesmo dia útil.",
  },
  {
    slug: "warranty",
    title: "Garantia de 90 dias",
    body: "Todo serviço tem garantia por escrito, sem letras miúdas.",
  },
  { slug: "free-quote", title: "Orçamento sem custo", body: "Você só paga se aprovar o serviço." },
] as const;

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <Text as="h1" k="home.hero.title" description="Título principal" maxLength={160}>
          Consertos rápidos, feitos com cuidado
        </Text>
        <Text as="p" className="lead" multiline k="home.hero.lead" maxLength={1000}>
          Há mais de 20 anos cuidando dos equipamentos da sua casa e da sua empresa.
        </Text>
        <Text as={Link} href="/contato" className="button" k="home.hero.cta" maxLength={160}>
          Peça um orçamento
        </Text>
      </section>

      {/* A list: the CLI turns each item into its own keys (home.features.<slug>.title/body). */}
      <ul className="features">
        {features.map((feature) => (
          <li key={feature.slug}>
            <Text as="h2" k={`home.features.${feature.slug}.title`} maxLength={160}>
              {feature.title}
            </Text>
            <Text as="p" multiline k={`home.features.${feature.slug}.body`} maxLength={1000}>
              {feature.body}
            </Text>
          </li>
        ))}
      </ul>
    </>
  );
}
