"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

type Props = { open: number; sealed: boolean; amount: string | null; color: string };

function amountTexture(text: string) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f6f9f1";
  g.fillRect(0, 0, 1024, 512);
  g.fillStyle = "#b3261e";
  g.textAlign = "center";
  g.font = "700 210px 'Zilla Slab', Georgia, serif";
  g.fillText(text, 512, 325);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A bank vault whose door opens by `open` (0 to 1) and bolts shut when sealed. */
export function VaultScene(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef(props);
  state.current = props;

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    const sun = new THREE.DirectionalLight("#fff4dc", 2.4);
    sun.position.set(-3, 5, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    scene.add(sun);

    const painted = new THREE.MeshStandardMaterial({ color: state.current.color, metalness: 0.35, roughness: 0.42 });
    const steel = new THREE.MeshStandardMaterial({ color: "#cfd6d2", metalness: 1, roughness: 0.24 });
    const brass = new THREE.MeshStandardMaterial({ color: "#d29a3a", metalness: 1, roughness: 0.28 });
    const inside = new THREE.MeshStandardMaterial({ color: "#24443a", metalness: 0.2, roughness: 0.8, side: THREE.BackSide });
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      parent.add(o);
      return o;
    };

    // Body: a square front with a round hole, extruded back.
    const front = new THREE.Shape();
    front.moveTo(-1.6, -1.6).lineTo(1.6, -1.6).lineTo(1.6, 1.6).lineTo(-1.6, 1.6).closePath();
    const hole = new THREE.Path();
    hole.absarc(0, 0, 1.18, 0, Math.PI * 2, true);
    front.holes.push(hole);
    const root = new THREE.Group();
    scene.add(root);
    mesh(new THREE.ExtrudeGeometry(front, { depth: 1.5, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 4, curveSegments: 64 }), painted, root, 0, 0, -1.5);
    mesh(new THREE.TorusGeometry(1.22, 0.07, 20, 96), steel, root, 0, 0, 0.07);
    mesh(new THREE.CylinderGeometry(1.18, 1.18, 1.4, 64, 1, true).rotateX(Math.PI / 2), inside, root, 0, 0, -0.75);
    mesh(new THREE.CircleGeometry(1.18, 64), new THREE.MeshStandardMaterial({ color: "#1b352d", roughness: 0.9 }), root, 0, 0, -1.4);

    const card = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 0.875), new THREE.MeshStandardMaterial({ roughness: 0.9, transparent: true, opacity: 0 }));
    card.position.set(0, 0, -0.5);
    root.add(card);

    // Door, hinged on the left.
    const hinge = new THREE.Group();
    hinge.position.set(-1.25, 0, 0.1);
    root.add(hinge);
    const door = new THREE.Group();
    door.position.set(1.25, 0, 0);
    hinge.add(door);
    mesh(new THREE.CylinderGeometry(1.14, 1.08, 0.34, 72).rotateX(Math.PI / 2), painted, door);
    mesh(new THREE.TorusGeometry(1.02, 0.045, 16, 96), brass, door, 0, 0, 0.18);
    mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 64).rotateX(Math.PI / 2), steel, door, 0, 0, 0.2);
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      mesh(new THREE.SphereGeometry(0.035, 12, 12), steel, door, Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0.18);
    }
    const wheel = new THREE.Group();
    wheel.position.z = 0.36;
    door.add(wheel);
    mesh(new THREE.TorusGeometry(0.4, 0.045, 16, 64), brass, wheel);
    for (let i = 0; i < 3; i++) mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 12).rotateZ((i * Math.PI) / 3), brass, wheel);
    mesh(new THREE.SphereGeometry(0.1, 24, 24), brass, wheel);
    const bolts = Array.from({ length: 8 }, (_, i) => {
      const g = new THREE.Group();
      g.rotation.z = (i / 8) * Math.PI * 2 + Math.PI / 8;
      root.add(g);
      return mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.5, 24).rotateZ(Math.PI / 2), steel, g, 1.6, 0, 0.22);
    });

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.position.set(1.5, 0.75, Math.max(8.6, 8.6 / (w / h)));
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    let shown: string | null = null;
    let angle = 0;
    let bolt = 0;
    let shake = 0;
    let wasSealed = false;
    let last = performance.now();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    renderer.setAnimationLoop((now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const p = state.current;
      const target = p.sealed ? 0 : p.open * 2.0;
      const before = angle;
      angle += (target - angle) * (1 - Math.exp(-dt * (p.sealed ? 9 : 3.2)));
      hinge.rotation.y = -angle;
      wheel.rotation.z += (angle - before) * 9;
      if (p.sealed && !wasSealed) shake = 1;
      wasSealed = p.sealed;
      shake *= Math.exp(-dt * 5);
      bolt += ((p.sealed && angle < 0.08 ? 1 : 0) - bolt) * (1 - Math.exp(-dt * 10));
      bolts.forEach((b) => (b.position.x = 1.62 - bolt * 0.42));
      if (p.amount !== shown) {
        shown = p.amount;
        const m = card.material;
        m.map?.dispose();
        m.map = shown ? amountTexture(shown) : null;
        m.needsUpdate = true;
      }
      card.material.opacity += ((shown ? 1 : 0) - card.material.opacity) * (1 - Math.exp(-dt * 4));
      const drift = still ? 0 : Math.sin(now / 2600) * 0.07;
      root.rotation.y = drift;
      root.position.x = still ? 0 : Math.sin(now / 18) * 0.06 * shake;
      renderer.render(scene, camera);
    });
    return () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={host} className="h-full w-full" aria-hidden />;
}
