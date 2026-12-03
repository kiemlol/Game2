import {modifyIncomingSkillDamage,skillMobControl,markSkillDowned,downedSkillPacket} from './skills.mjs';
import {getCharacterStats} from './economy.mjs';
// Independent world rules: these values are not recovered production formulas.
export const COMBAT_RULES = Object.freeze({ aggroRange: 150, leashRange: 260, meleeRange: 42, mobSpeed: 48, attackInterval: 1200 });
export function tickCombat(world, now) {
  const dt = Math.min(0.2, Math.max(0, (now - (world.lastCombatTick || now)) / 1000));
  world.lastCombatTick = now;
  for (const [key, map] of world.maps) {
    const mapId=map.mapId||key;
    const candidates = [...world.players.entries()].filter(([ws, p]) => ws.readyState === 1 && p.character?.mapId === mapId && p.character.hp > 0 && (!map.owner || map.owner===p.account?.id));
    for (const mob of map.mobs.values()) {
      if (mob.d || !mob.aggressive || !candidates.length) continue;
      const eligible=candidates.filter(([,p])=>p.character.hp>0&&(mob.requireStage||0)<=p.character.save.stage);
      if(!eligible.length)continue;
      const closest = eligible.map(([socket, player]) => ({socket, player, distance: Math.hypot(player.character.x - mob.x, player.character.y - mob.y)})).sort((a,b) => a.distance-b.distance)[0];
      if (closest.distance > COMBAT_RULES.aggroRange) { mob.st='idle'; continue; }
      const c=closest.player.character;
      const control=skillMobControl(mob,now);
      if (closest.distance > COMBAT_RULES.meleeRange) {
        if (!control.canMove) continue;
        const step=Math.min(closest.distance-COMBAT_RULES.meleeRange, COMBAT_RULES.mobSpeed*control.speedMultiplier*dt);
        const x=mob.x+(c.x-mob.x)/closest.distance*step,y=mob.y+(c.y-mob.y)/closest.distance*step;
        if(world.walkable(mapId,x,y)){mob.x=x;mob.y=y;mob.st='walk';}
        continue;
      }
      if (!control.canAttack) continue;
      mob.st='attack';
      if(now-(mob.hitAt||0)<COMBAT_RULES.attackInterval)continue;
      mob.hitAt=now;
      const damage=modifyIncomingSkillDamage(world,closest.player,Math.max(1,4-getCharacterStats(world,closest.player).def),now);
      c.hp=Math.max(0,c.hp-damage); closest.player.dirty=true;
      world.send(closest.socket,{op:'hurt',hp:c.hp,mp:c.mp,bp:c.bp,dmg:damage});
      if(c.hp===0){markSkillDowned(closest.player,now);world.send(closest.socket,downedSkillPacket(closest.player,now));}
      world.send(closest.socket,{op:'you',seq:closest.player.sequence||0,ep:closest.player.epoch,...world.position(closest.player),fix:false});
    }
  }
}
