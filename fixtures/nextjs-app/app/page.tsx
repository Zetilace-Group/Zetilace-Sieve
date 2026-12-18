import Link from "next/link";
import { subscribe } from "./actions";
import { ClientCounter } from "./client-counter";

export default function HomePage() {
  return (
    <main>
      <h1>Next.js App Fixture</h1>
      <ClientCounter />
      <form action={subscribe}>
        <input name="email" type="email" placeholder="you@example.com" required />
        <button type="submit">Subscribe</button>
      </form>
      <Link href="/legacy">Legacy Pages Router route</Link>
    </main>
  );
}
