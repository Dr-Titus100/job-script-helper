#!/bin/bash
#PBS -N train
#PBS -q gpuq
#PBS -l select=1:ncpus=8:mpiprocs=1:ompthreads=8:mem=64gb:ngpus=1
#PBS -l walltime=30:30:00
#PBS -J 1-10
#PBS -j oe
#PBS -m ea
#PBS -M someone@example.edu

cd "$PBS_O_WORKDIR"
echo "Job $PBS_JOBID started on $(hostname) at $(date)"
echo "Array task $PBS_ARRAY_INDEX"

eval "$(conda shell.bash hook)"
conda activate torch
export OMP_NUM_THREADS=8

python run.py "${PBS_ARRAY_INDEX}"
