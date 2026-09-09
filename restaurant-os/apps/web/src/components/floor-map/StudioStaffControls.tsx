import { useTranslation } from 'react-i18next';
import { studioT } from '../../i18n/studio-copy';
import { Check, Move, RotateCcw, RotateCw } from 'lucide-react';
import type { StudioAppearance, StudioObject } from './salon-studio-model';
import { STUDIO_STAFF_POSITION_LIMIT, studioStaffCustomPlacement, studioStaffRole, studioStaffSettings, studioStaffSidePlacement } from './salon-staff-model';

type StaffPatch = Partial<NonNullable<StudioAppearance['staff']>>;
export function StudioStaffControls({ object, onChange }: { object: StudioObject; onChange: (patch: StaffPatch) => void }) {
  useTranslation();
  const staff = studioStaffSettings(object.appearance);
  const role = studioStaffRole(object.appearance);
  const pose = studioStaffCustomPlacement(object.appearance, object.width / 100, object.height / 100);
  const roleName = role === 'cook' ? studioT('operation.cook') : role === 'bartender' ? studioT('operation.bartender') : studioT('operation.cashier');
  const reposition = (patch: StaffPatch) => {
    const next = { ...pose, ...patch };
    if (next.x !== undefined) next.x = Math.round(next.x * 1000) / 1000;
    if (next.z !== undefined) next.z = Math.round(next.z * 1000) / 1000;
    onChange(next);
  };
  const number = (value: string, fallback: number, min: number, max: number) => value.trim() && Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback;
  return <>
    <div className="studio-staff-heading"><strong>{roleName}</strong><span>{staff.placement === 'custom' ? studioT('operation.freePosition') : studioT('operation.autoPosition')}</span></div>
    <label className="studio-checkbox"><input type="checkbox" checked={staff.visible} onChange={event => onChange({ visible: event.target.checked })} />{studioT('operation.staffVisible')}</label>
    {staff.visible && <>
      <p className="studio-staff-drag-note"><Move size={18} /><span>{studioT('operation.staffDragHelp')}</span></p>
      <div className="studio-property-block"><span>{studioT('operation.staffSide')}</span><div className="studio-staff-sides">
        {([['front', studioT('operation.front')], ['back', studioT('operation.back')], ['left', studioT('operation.left')], ['right', studioT('operation.right')]] as const).map(([side, label]) => <button type="button" key={side} onClick={() => onChange(studioStaffSidePlacement(object.appearance, object.width / 100, object.height / 100, side))}>{label}</button>)}
      </div></div>
      <div className="studio-field-pair"><label>{studioT('operation.staffX')}<input type="number" min={-STUDIO_STAFF_POSITION_LIMIT} max={STUDIO_STAFF_POSITION_LIMIT} step={.05} value={Math.round(pose.x * 100) / 100} onChange={event => reposition({ x: number(event.target.value, pose.x, -STUDIO_STAFF_POSITION_LIMIT, STUDIO_STAFF_POSITION_LIMIT) })} /></label><label>{studioT('operation.staffZ')}<input type="number" min={-STUDIO_STAFF_POSITION_LIMIT} max={STUDIO_STAFF_POSITION_LIMIT} step={.05} value={Math.round(pose.z * 100) / 100} onChange={event => reposition({ z: number(event.target.value, pose.z, -STUDIO_STAFF_POSITION_LIMIT, STUDIO_STAFF_POSITION_LIMIT) })} /></label></div>
      <label>{studioT('operation.staffDirection')}<div className="studio-rotation"><button type="button" aria-label={studioT('operation.staffTurnLeft')} onClick={() => reposition({ rotation: (pose.rotation + 315) % 360 })}><RotateCcw size={15} /></button><input type="number" aria-label={studioT('operation.staffAngle')} min={0} max={360} step={15} value={pose.rotation} onChange={event => reposition({ rotation: number(event.target.value, pose.rotation, 0, 360) % 360 })} /><span>°</span><button type="button" aria-label={studioT('operation.staffTurnRight')} onClick={() => reposition({ rotation: (pose.rotation + 45) % 360 })}><RotateCw size={15} /></button></div></label>
      <div className="studio-staff-nudge" aria-label={studioT('operation.staffFine')}>
        <button type="button" onClick={() => reposition({ z: Math.max(-STUDIO_STAFF_POSITION_LIMIT, pose.z - .05) })} aria-label={studioT('operation.staffBack')}>↑</button>
        <button type="button" onClick={() => reposition({ x: Math.max(-STUDIO_STAFF_POSITION_LIMIT, pose.x - .05) })} aria-label={studioT('operation.staffLeft')}>←</button>
        <span>{studioT('operation.staffNudge')}</span>
        <button type="button" onClick={() => reposition({ x: Math.min(STUDIO_STAFF_POSITION_LIMIT, pose.x + .05) })} aria-label={studioT('operation.staffRight')}>→</button>
        <button type="button" onClick={() => reposition({ z: Math.min(STUDIO_STAFF_POSITION_LIMIT, pose.z + .05) })} aria-label={studioT('operation.staffFront')}>↓</button>
      </div>
      <button type="button" className="studio-button studio-staff-reset" onClick={() => onChange({ placement: 'auto', side: 'auto', offset: undefined, x: undefined, z: undefined, rotation: undefined })}><RotateCcw size={14} />{studioT('operation.staffReset')}</button>
      <label>{studioT('operation.staffUniform')}<input type="color" value={staff.uniform} onChange={event => onChange({ uniform: event.target.value })} /></label>
    </>}
    <label className="studio-checkbox"><input type="checkbox" checked={staff.animated} onChange={event => onChange({ animated: event.target.checked })} />{studioT('operation.staffAnimate')}</label>
    <p className="studio-help"><Check size={13} /> {studioT('operation.staffPlacementHelp')}</p>
  </>;
}
