import Link from "next/link";
import { Logo } from "@/components/Logo";
import { StatusForm } from "./StatusForm";

export const metadata = {
  title: "TENZIA — Status pošiljke",
  description: "Proverite status pošiljke pomoću broja telefona ili porudžbine.",
};

export default function StatusPage() {
  return (
    <main className="mx-auto max-w-lg px-4 py-8 sm:py-12">
      <Logo />
      <div className="card">
        <h1 className="text-xl font-bold">Status pošiljke</h1>
        <p className="mt-2 text-sm leading-relaxed">
          Ako ste tražili zamenu, izaberite originalnu porudžbinu da vidite status zamenske pošiljke.
        </p>
        <StatusForm />
      </div>
      <Link href="/zahtev" className="mt-6 block text-center text-sm underline underline-offset-4">
        Zamena ili refundacija
      </Link>
    </main>
  );
}
