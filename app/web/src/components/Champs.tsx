import { Fragment, type ReactNode } from 'react';

/** Liste libellé / valeur d'une fiche ; les valeurs absentes ne sont pas affichées. */
export default function Champs({ champs }: { champs: [string, ReactNode][] }) {
  const presents = champs.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false && v !== '—');
  if (!presents.length) return <div className="small muted">Non renseigné.</div>;
  return (
    <dl className="kv compact">
      {presents.map(([k, v]) => (
        <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>
      ))}
    </dl>
  );
}
