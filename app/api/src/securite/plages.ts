export interface PlageAdresse {
  debut: string;
  fin: string;
}

/** Normalise une adresse vue par le serveur (IPv4 encapsulée en IPv6, boucle locale). */
export function normaliserAdresse(adresse: string): string {
  const a = adresse.trim();
  if (a === '::1') return '127.0.0.1';
  const encapsulee = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  return encapsulee ? encapsulee[1]! : a;
}

export function ipv4VersNombre(adresse: string): number | null {
  const parties = adresse.split('.');
  if (parties.length !== 4) return null;
  let valeur = 0;
  for (const partie of parties) {
    if (!/^\d{1,3}$/.test(partie)) return null;
    const octet = Number(partie);
    if (octet > 255) return null;
    valeur = valeur * 256 + octet;
  }
  return valeur;
}

/** Sans plage active, aucune adresse n'est autorisée. Seul IPv4 est géré par les plages. */
export function adresseAutorisee(adresse: string, plages: PlageAdresse[]): boolean {
  const valeur = ipv4VersNombre(normaliserAdresse(adresse));
  if (valeur == null) return false;
  return plages.some((p) => {
    const debut = ipv4VersNombre(p.debut);
    const fin = ipv4VersNombre(p.fin);
    return debut != null && fin != null && valeur >= debut && valeur <= fin;
  });
}
