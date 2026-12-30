"""Reproduce the TU Wien GigaBot cross-check on 19 physical captures.
Usage: python benchmark-physical.py /path/to/gigabot_n46_v1.zip > physical-check.json
Requires Node, NumPy, SciPy, VTK. No network calls. See example/gigabot-source.json.
"""
import csv
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import zipfile

import numpy as np
from scipy.spatial.transform import Rotation
from vtkmodules.vtkCommonCore import reference, vtkVersion
from vtkmodules.vtkCommonDataModel import vtkStaticCellLocator
from vtkmodules.vtkIOGeometry import vtkSTLReader

ROOT = Path(__file__).parent.resolve()
NODE = """
import {parseSTL, analyze, triangle, buildTriangleBVH, nearestTriangle} from './core.mjs'
import fs from 'node:fs'
const stl=fs.readFileSync('example/gigabot-cad.stl')
const mesh=parseSTL(stl.buffer.slice(stl.byteOffset,stl.byteOffset+stl.byteLength),1)
const tree=buildTriangleBVH(mesh.map(t=>triangle(t)))
const out=JSON.parse(fs.readFileSync(0,'utf-8')).map(points=>{
  const {comparison}=analyze(new Float64Array(points.flat()),mesh,1,1,1)
  return [comparison,points.map(p=>Math.sqrt(nearestTriangle(tree,p)))]
})
console.log(JSON.stringify(out))
"""


def run(archive):
    base = 'gigabot_n46_v1/'
    source=json.loads((ROOT/'example/gigabot-source.json').read_text())
    path=ROOT/'example/gigabot-cad.stl'
    with zipfile.ZipFile(archive) as z:
        assert z.read(base+'object/model.stl')==path.read_bytes()
        labels=z.read(base+'real/scans/labels.csv')
        assert hashlib.sha256(labels).hexdigest()==source['sha256']['labels.csv']
        crops={}
        excluded=[]
        for row in csv.DictReader(io.StringIO(labels.decode())):
            name=row['id']
            if row['part_present']!='True' or row['accepted']!='True':
                excluded.append(name)
                continue
            with np.load(io.BytesIO(z.read(base+'real/scans/'+name+'.npz')),allow_pickle=False) as data:
                cloud=data['points'].reshape(-1,3).astype(float)
            trans=np.array([float(row['est_cam_'+k]) for k in 'xyz'])
            rot=Rotation.from_quat([float(row['est_cam_q'+k]) for k in 'xyzw'])
            part=1000*rot.inv().apply(cloud[np.all(np.isfinite(cloud),axis=1)]-trans)
            roi=part[((part>=source['crop_lo_mm']) & (part<=source['crop_hi_mm'])).all(axis=1)]
            assert len(roi)>0
            crops[name]=roi
    assert len(crops)==19 and len(excluded)==2
    assert len(crops[source['frame']])==source['crop_points']
    reader=vtkSTLReader()
    reader.SetFileName(str(path))
    reader.Update()
    locator=vtkStaticCellLocator()
    locator.SetDataSet(reader.GetOutput())
    locator.BuildLocator()
    result=json.loads(subprocess.run(['node','--input-type=module','-e',NODE],cwd=ROOT,
        input=json.dumps([p.tolist() for p in crops.values()]),capture_output=True,check=True,text=True).stdout)
    cases=[]
    for (name,points),(report,distances) in zip(crops.items(),result,strict=True):
        check=[]
        for point in points:
            distance=reference(0.)
            locator.FindClosestPoint(point,[0.,0.,0.],reference(0),reference(0),distance)
            check.append(np.sqrt(float(distance)))
        errors=np.abs(np.array(check)-distances)
        rms=np.sqrt(np.mean(np.square(check)))
        assert np.max(errors)<1e-8, (name,np.max(errors))
        assert abs(rms-report['rms'])<1e-8
        assert abs(sorted(check)[int(np.ceil(len(check)*.95))-1]-report['p95'])<1e-8
        cases.append(dict(frame=name,n=len(points),rms_mm=report['rms'],p95_mm=report['p95'],
                          max_mm=report['max'],max_difference_vtk_mm=float(np.max(errors))))
    return dict(doi=source['doi'],license=source['license'],engine='vtkStaticCellLocator '+vtkVersion.GetVTKVersion(),
        method='Published estimated pose, inverse transform and fixed crop in mm. Unsigned point-to-CAD distances. No ICP refit. Not a scanner calibration or evidence of physical dimensional accuracy.',
        excluded=excluded,total_points=sum(c['n'] for c in cases),
        max_difference_vtk_mm=max(c['max_difference_vtk_mm'] for c in cases),cases=cases)


if __name__=='__main__':
    print(json.dumps(run(sys.argv[1]),indent=2))

