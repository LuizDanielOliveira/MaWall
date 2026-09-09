import { memo, useEffect, useMemo, type CSSProperties } from 'react';
import { buildStudioSeatedGuestGeometry, studioArcadeAppearance, type AvatarSeed } from './studio-arcade-geometry';
import './studio-arcade-avatar.css';

export interface StudioArcadeAvatarProps {
  seed: AvatarSeed;
  index?: number;
  walking?: boolean;
  className?: string;
}

/** CSS sprite walks independently of the demand-rendered restaurant canvas. */
export const StudioArcadeAvatar = memo(function StudioArcadeAvatar({ seed, index = 0, walking = false, className = '' }: StudioArcadeAvatarProps) {
  const look = studioArcadeAppearance(seed, index);
  const style = {
    '--avatar-skin': look.skin, '--avatar-shirt': look.shirt,
    '--avatar-trousers': look.trousers, '--avatar-hair': look.hair,
    '--avatar-step-delay': `${index % 4 * -.11}s`,
  } as CSSProperties;
  return <span className={`mawall-avatar ${walking ? 'mawall-avatar--walking' : ''} ${className}`} style={style} data-character-style={look.style} aria-hidden="true">
    <span className="mawall-avatar__shadow" />
    <span className="mawall-avatar__person">
      <span className="mawall-avatar__arm mawall-avatar__arm--left" />
      <span className="mawall-avatar__leg mawall-avatar__leg--left"><span /></span>
      <span className="mawall-avatar__leg mawall-avatar__leg--right"><span /></span>
      <span className="mawall-avatar__body"><span className="mawall-avatar__collar" /><span className="mawall-avatar__pocket" /></span>
      <span className="mawall-avatar__arm mawall-avatar__arm--right" />
      <span className="mawall-avatar__ear mawall-avatar__ear--left" />
      <span className="mawall-avatar__ear mawall-avatar__ear--right" />
      <span className="mawall-avatar__head">
        <span className="mawall-avatar__hair" />
        <span className="mawall-avatar__eyes" />
        <span className="mawall-avatar__nose" />
        <span className="mawall-avatar__smile" />
      </span>
    </span>
  </span>;
});

export const StudioSeatedGuest = memo(function StudioSeatedGuest({ index, seed = 'mawall' }: { index: number; seed?: AvatarSeed }) {
  const geometry = useMemo(() => buildStudioSeatedGuestGeometry(seed, index), [seed, index]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} castShadow receiveShadow>
    <meshStandardMaterial vertexColors roughness={.82} metalness={0} />
  </mesh>;
});
