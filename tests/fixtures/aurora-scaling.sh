#!/bin/bash
#PBS -N scale
#PBS -A MyProject
#PBS -q debug-scaling
#PBS -l select=8
#PBS -l walltime=00:30:00
#PBS -l place=scatter
#PBS -l filesystems=home:flare
#PBS -j oe

cd "$PBS_O_WORKDIR"
echo "Job $PBS_JOBID started on $(hostname) at $(date)"

module load frameworks
export OMP_NUM_THREADS=8

mpiexec -n 96 -ppn 12 --depth=8 --cpu-bind depth python train.py
