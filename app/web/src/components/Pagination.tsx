import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function Pagination({ page, suivante, changer }: { page: number; suivante: boolean; changer: (page: number) => void }) {
  if (page === 1 && !suivante) return null;
  return (
    <div className="card-foot row-between">
      <button className="btn sm" disabled={page <= 1} onClick={() => changer(page - 1)}>
        <ChevronLeft /> Précédent
      </button>
      <span className="small muted">Page {page}</span>
      <button className="btn sm" disabled={!suivante} onClick={() => changer(page + 1)}>
        Suivant <ChevronRight />
      </button>
    </div>
  );
}
