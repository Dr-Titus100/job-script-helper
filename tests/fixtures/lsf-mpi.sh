#!/bin/bash
#BSUB -J HELLOWORLD
#BSUB -P proj42
#BSUB -q normal
#BSUB -n 96
#BSUB -R "span[ptile=48]"
#BSUB -R "rusage[mem=2GB]"
#BSUB -W 0:05
#BSUB -o lsf-%J.out
#BSUB -x

echo "Job $LSB_JOBID started on $(hostname) at $(date)"

module load openmpi

mpirun ./hello_world
