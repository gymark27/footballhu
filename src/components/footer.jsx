// ============================================================
// Lábléc
// src/components/footer.jsx
// ============================================================

import React from "react";
import { Link } from "react-router-dom";

const LINKS = [
  { to: "/webshop", label: "Webshop" },
  { to: "/hasznalt", label: "Használt cipők" },
  { to: "/bootsfinder", label: "BootsFinder" },
  { to: "/rolunk", label: "Rólunk" },
  { to: "/adatvedelem", label: "Adatkezelési tájékoztató" },
  { to: "/impresszum", label: "Impresszum" },
];

export default function Footer() {
  return (
    <footer className="border-t border-white/10 bg-neutral-950/80">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-md">
          <p className="font-display text-xl font-bold text-white">FootballHu</p>
          <p className="text-meta mt-2 text-gray-400">
            Futballcipők árai egy helyen. A vásárlás a webshopokban történik.
            Egyetemi szakdolgozati projekt; zárt tesztidőszak, az árak tájékoztató jellegűek.
          </p>
          <a href="mailto:info@footballhu.com" className="text-meta mt-3 inline-block text-indigo-300 hover:text-indigo-200">
            info@footballhu.com
          </a>
        </div>

        <nav aria-label="Lábléc">
          <ul className="grid grid-cols-2 gap-x-8 gap-y-2 sm:grid-cols-3 md:grid-cols-1">
            {LINKS.map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="text-meta text-gray-400 transition-colors hover:text-white">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t border-white/5 py-4 text-center text-meta text-gray-600">
        © {new Date().getFullYear()} FootballHu
      </div>
    </footer>
  );
}
