import Link from "next/link";

export default function NotFound() {
  return (
    <section className="message">
      <h1>Page introuvable</h1>
      <p>Ce spectacle n'existe pas ou a été retiré du programme.</p>
      <Link href="/#programme" className="button">Voir le programme</Link>
    </section>
  );
}
