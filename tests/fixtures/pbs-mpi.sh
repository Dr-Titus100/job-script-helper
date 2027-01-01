#!/bin/bash
#PBS -N HELLOWORLD
#PBS -A proj42
#PBS -q workq
#PBS -l select=2:ncpus=48:mpiprocs=48:mem=180gb
#PBS -l walltime=00:05:00
#PBS -l place=excl
#PBS -o hello.log
#PBS -j oe

cd "$PBS_O_WORKDIR"
echo "Job $PBS_JOBID started on $(hostname) at $(date)"

module load openmpi

mpirun -n 96 ./hello_world
