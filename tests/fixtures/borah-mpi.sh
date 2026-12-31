#!/bin/bash
#SBATCH --job-name=HELLOWORLD
#SBATCH --partition=bsudfq
#SBATCH --nodes=2
#SBATCH --ntasks=96
#SBATCH --cpus-per-task=1
#SBATCH --mem=180G
#SBATCH --time=00:05:00
#SBATCH --output=log_slurm.o%j
#SBATCH --exclusive

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

module load borah-base openmpi/4.1.3/gcc/12.1.0

mpirun -n 96 ./hello_world
