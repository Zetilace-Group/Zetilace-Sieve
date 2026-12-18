import type { GetServerSideProps } from "next";

interface LegacyPageProps {
  renderedAt: string;
}

export default function LegacyPage({ renderedAt }: LegacyPageProps) {
  return (
    <main>
      <h1>Pages Router Fixture</h1>
      <p>Rendered on the server at {renderedAt}</p>
    </main>
  );
}

export const getServerSideProps: GetServerSideProps<LegacyPageProps> = async () => {
  return { props: { renderedAt: new Date().toISOString() } };
};
