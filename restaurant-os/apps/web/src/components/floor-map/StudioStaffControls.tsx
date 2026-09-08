import { Check, Move, RotateCcw, RotateCw } from 'lucide-react';
import type { StudioAppearance, StudioObject } from './salon-studio-model';
import { STUDIO_STAFF_POSITION_LIMIT, studioStaffCustomPlacement, studioStaffRole, studioStaffSettings, studioStaffSidePlacement } from './salon-staff-model';

type StaffPatch = Partial<NonNullable<StudioAppearance['staff']>>;
export function StudioStaffControls({ object, onChange }: { object: StudioObject; onChange: (patch: StaffPatch) => void }) {
  const staff = studioStaffSettings(object.appearance);
  const role = studioStaffRole(object.appearance);
  const pose = studioStaffCustomPlacement(object.appearance, object.width / 100, object.height / 100);
  const roleName = role === 'cook' ? 'Cozinheiro' : role === 'bartender' ? 'Bartender' : 'Atendente do caixa';
  const reposition = (patch: StaffPatch) => {
    const next = { ...pose, ...patch };
    if (next.x !== undefined) next.x = Math.round(next.x * 1000) / 1000;
    if (next.z !== undefined) next.z = Math.round(next.z * 1000) / 1000;
    onChange(next);
  };
  const number = (value: string, fallback: number, min: number, max: number) => value.trim() && Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback;
  return <>
    <div className="studio-staff-heading"><strong>{roleName}</strong><span>{staff.placement === 'custom' ? 'Posição livre' : 'Posição automática'}</span></div>
    <label className="studio-checkbox"><input type="checkbox" checked={staff.visible} onChange={event => onChange({ visible: event.target.checked })} />Mostrar funcionário</label>
    {staff.visible && <>
      <p className="studio-staff-drag-note"><Move size={18} /><span>Arraste o personagem no salão. A seta no chão indica para onde ele olha.</span></p>
      <div className="studio-property-block"><span>Colocar ao lado da estação</span><div className="studio-staff-sides">
        {([['front', 'Frente'], ['back', 'Atrás'], ['left', 'Esquerda'], ['right', 'Direita']] as const).map(([side, label]) => <button type="button" key={side} onClick={() => onChange(studioStaffSidePlacement(object.appearance, object.width / 100, object.height / 100, side))}>{label}</button>)}
      </div></div>
      <div className="studio-field-pair"><label>Posição lateral (m)<input type="number" min={-STUDIO_STAFF_POSITION_LIMIT} max={STUDIO_STAFF_POSITION_LIMIT} step={.05} value={Math.round(pose.x * 100) / 100} onChange={event => reposition({ x: number(event.target.value, pose.x, -STUDIO_STAFF_POSITION_LIMIT, STUDIO_STAFF_POSITION_LIMIT) })} /></label><label>Posição em profundidade (m)<input type="number" min={-STUDIO_STAFF_POSITION_LIMIT} max={STUDIO_STAFF_POSITION_LIMIT} step={.05} value={Math.round(pose.z * 100) / 100} onChange={event => reposition({ z: number(event.target.value, pose.z, -STUDIO_STAFF_POSITION_LIMIT, STUDIO_STAFF_POSITION_LIMIT) })} /></label></div>
      <label>Direção<div className="studio-rotation"><button type="button" aria-label="Girar funcionário para esquerda" onClick={() => reposition({ rotation: (pose.rotation + 315) % 360 })}><RotateCcw size={15} /></button><input type="number" aria-label="Direção do funcionário em graus" min={0} max={360} step={15} value={pose.rotation} onChange={event => reposition({ rotation: number(event.target.value, pose.rotation, 0, 360) % 360 })} /><span>°</span><button type="button" aria-label="Girar funcionário para direita" onClick={() => reposition({ rotation: (pose.rotation + 45) % 360 })}><RotateCw size={15} /></button></div></label>
      <div className="studio-staff-nudge" aria-label="Ajustes finos do funcionário">
        <button type="button" onClick={() => reposition({ z: Math.max(-STUDIO_STAFF_POSITION_LIMIT, pose.z - .05) })} aria-label="Mover funcionário 5 centímetros para trás">↑</button>
        <button type="button" onClick={() => reposition({ x: Math.max(-STUDIO_STAFF_POSITION_LIMIT, pose.x - .05) })} aria-label="Mover funcionário 5 centímetros para esquerda">←</button>
        <span>5 cm</span>
        <button type="button" onClick={() => reposition({ x: Math.min(STUDIO_STAFF_POSITION_LIMIT, pose.x + .05) })} aria-label="Mover funcionário 5 centímetros para direita">→</button>
        <button type="button" onClick={() => reposition({ z: Math.min(STUDIO_STAFF_POSITION_LIMIT, pose.z + .05) })} aria-label="Mover funcionário 5 centímetros para frente">↓</button>
      </div>
      <button type="button" className="studio-button studio-staff-reset" onClick={() => onChange({ placement: 'auto', side: 'auto', offset: undefined, x: undefined, z: undefined, rotation: undefined })}><RotateCcw size={14} />Voltar à posição automática</button>
      <label>Cor do uniforme<input type="color" value={staff.uniform} onChange={event => onChange({ uniform: event.target.value })} /></label>
    </>}
    <label className="studio-checkbox"><input type="checkbox" checked={staff.animated} onChange={event => onChange({ animated: event.target.checked })} />Animar no modo Operação</label>
    <p className="studio-help"><Check size={13} /> A posição acompanha a estação ao mover ou girar. Desfazer também recupera os ajustes do funcionário.</p>
  </>;
}
