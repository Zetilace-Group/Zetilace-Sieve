import { renderTemplate } from "./lib/barrel";
import { ClientPanel } from "./client-panel";

export default function HomePage() {
  const title = renderTemplate("hello");
  return (
    <main>
      <h1>{title}</h1>
      <ClientPanel />
    </main>
  );
}
